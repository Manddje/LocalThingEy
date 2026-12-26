import { isIP } from 'node:net';

import Homey from 'homey';

import type { OwnThingsApp } from '../../app';
import { discoverAppliances } from '../appliance/discovery';
import { ApplianceIdentity, NoApplianceError, probe } from '../appliance/pairing';
import { ApplianceType } from '../devices/common';
import { LegacyClient, LegacyHttpError, TokenRejectedError } from '../legacy/client';
import { LEGACY_PORT, request as legacyRequest } from '../legacy/https';
import { CallbackCertificateRejectedError, CallbackPortUnavailableError, obtainDeviceToken } from '../legacy/token';
import { OCF_TYPES } from '../legacy/translate';
import {
  ApplianceCredential,
  CredentialHint,
  OwnerKeyRejectedError,
  OwnershipPreconditionError,
  PLAINTEXT_PORTS,
  PskSecret,
  advertisedPorts,
  normalizePskIdentity,
  normalizePskKey,
  readCredentialHint,
  suggestsPsk,
  takeOwnership,
} from '../protocol';

interface ProbeRequest {
  host?: string;
  /** The plaintext port the search found this appliance on. */
  plaintextPort?: number;
  pskIdentity?: string;
  pskKey?: string;
  /** A device token for an appliance on the 8888 bridge. */
  token?: string;
  /**
   * Take ownership of a factory-reset appliance over OCF: the app becomes the
   * sole owner and generates its own key. Destructive — it removes the device
   * from SmartThings. The pair view sets this only after its warning step.
   */
  takeOwnership?: boolean;
}

/** One appliance of this driver's type that the search found. */
interface FoundAppliance {
  host: string;
  plaintextPort: number;
  name: string;
  /** Already a device of this driver. */
  added: boolean;
}

interface SearchResult {
  appliances: FoundAppliance[];
  /** Devices of another type were found too. */
  others: boolean;
}

/** Asks the pair view for a device token: the appliance answers on 8888 only. */
interface NeedsToken {
  needsToken: true;
}

/** A token request running in the background of a pairing session. */
interface TokenRequest {
  state: 'waiting' | 'done' | 'failed';
  token?: string;
  error?: string;
}

const TOKEN_TIMEOUT_MS = 90000;

/** Asks the pair view for a pre-shared key, with the owner UUID when doxm has one. */
interface NeedsPsk {
  needsPsk: true;
  ownerUuid?: string;
  /** The device said it takes only a PSK, rather than failing a certificate. */
  pskOnly: boolean;
}

/** Pairing, by a search of the network or by IP address, shared by every appliance type. */
export abstract class ApplianceDriver extends Homey.Driver {
  protected abstract readonly type: ApplianceType;

  override async onPair(session: Parameters<Homey.Driver['onPair']>[0]): Promise<void> {
    session.setHandler('search', async () => this.search());
    let tokenRequest: TokenRequest | undefined;
    let tokenHost: string | undefined;
    let abort = new AbortController();
    let closed = false;
    // One request at a time: they share the port the appliance calls back on.
    let last: Promise<unknown> = Promise.resolve();
    session.setHandler('probe', async (request: ProbeRequest) => this.probe(request ?? {}));
    // Getting a token waits for the owner at the appliance, longer than one
    // call to the pair view may take, so it runs in the background and the
    // view asks how it is going.
    session.setHandler('legacy_token_start', async (request: { host?: string }) => {
      const host = String(request?.host ?? '').trim();
      if (tokenRequest?.state === 'waiting' && (!host || host === tokenHost)) return tokenRequest;
      if (isIP(host) === 0) throw new Error(this.homey.__('errors.invalid_host'));
      // Another appliance was chosen: its request replaces the one running.
      abort.abort();
      abort = new AbortController();
      if (closed) abort.abort();
      const { signal } = abort;
      const current: TokenRequest = { state: 'waiting' };
      tokenRequest = current;
      tokenHost = host;
      last = last.then(() => this.requestToken(host, signal)).then(
        (token) => Object.assign(current, token ? { state: 'done', token } : { state: 'failed', error: this.homey.__('errors.token_timeout') }),
        (error: Error) => Object.assign(current, { state: 'failed', error: this.tokenError(error) }),
      );
      return current;
    });
    session.setHandler('legacy_token_status', async () => tokenRequest ?? { state: 'failed' });
    session.setHandler('disconnect', async () => {
      closed = true;
      abort.abort();
    });
  }

  /** The appliances of this type on the network, for the pair view to offer. */
  private async search(): Promise<SearchResult> {
    let found;
    try {
      found = await discoverAppliances({ log: (message) => this.log(message) });
    } catch (error) {
      this.error('The network search failed', error);
      throw new Error(this.homey.__('errors.search_failed'));
    }
    const mine = found.filter((appliance) => appliance.types.includes(this.type.deviceType));
    const paired = new Set(this.getDevices().map((device) => String(device.getData().id).toLowerCase()));
    this.log(`Search found ${found.length} OCF device(s), ${mine.length} of this type`);
    return {
      appliances: mine.map(({ host, plaintextPort, name, deviceId }) => ({
        host,
        plaintextPort,
        name,
        added: paired.has(deviceId.toLowerCase()),
      })),
      others: found.some((appliance) => !mine.includes(appliance) && appliance.types.some((type) => type.startsWith('oic.d.'))),
    };
  }

  private async requestToken(host: string, signal: AbortSignal): Promise<string | undefined> {
    const app = this.homey.app as unknown as OwnThingsApp;
    return obtainDeviceToken({
      host,
      credential: await app.getCredential(),
      timeoutMs: TOKEN_TIMEOUT_MS,
      signal,
      log: (message) => this.log(`${host}: ${message}`),
    });
  }

  private tokenError(error: Error): string {
    if (error instanceof CallbackPortUnavailableError) return this.homey.__('errors.token_port');
    if (error instanceof CallbackCertificateRejectedError) return this.homey.__('errors.token_certificate');
    this.error('Token request failed', error);
    return error.message;
  }

  private async probe(request: ProbeRequest): Promise<object | NeedsToken> {
    const app = this.homey.app as unknown as OwnThingsApp;
    const host = String(request.host ?? '').trim();
    if (isIP(host) === 0) throw new Error(this.homey.__('errors.invalid_host'));
    const token = String(request.token ?? '').trim();
    if (token) return this.probeLegacy(host, token);
    if (request.takeOwnership) return this.probeTakeOwnership(host, request.plaintextPort);

    let psk: PskSecret | undefined;
    if (request.pskIdentity || request.pskKey) {
      // The identity is often filled in for the user; the key never is.
      if (!String(request.pskKey ?? '').trim()) throw new Error(this.homey.__('errors.psk_key_missing'));
      try {
        psk = { pskIdentity: normalizePskIdentity(request.pskIdentity), pskKey: normalizePskKey(request.pskKey) };
      } catch {
        throw new Error(this.homey.__('errors.invalid_psk'));
      }
    }

    // Plaintext and unauthenticated: which credential to try, and where. A
    // host can run more than one OCF stack, so the port the search found the
    // appliance on is asked before the usual ones.
    const found = Number(request.plaintextPort);
    const plaintextPorts =
      Number.isInteger(found) && found > 0 && found < 65536
        ? [found, ...PLAINTEXT_PORTS.filter((port) => port !== found)]
        : PLAINTEXT_PORTS;
    const [hint, advertised] = await Promise.all([
      psk ? Promise.resolve<CredentialHint>({}) : readCredentialHint(host, plaintextPorts),
      advertisedPorts(host, plaintextPorts),
    ]);
    this.log(`${host}: sct=${hint.sct ?? '?'}, advertised ports ${advertised.join(',') || 'none'}`);
    // Saying it takes only a PSK is a strong hint, not a rule: the app's
    // certificate is still tried once, on the ports the device advertises.
    const pskOnly = !psk && suggestsPsk(hint);

    let credential: ApplianceCredential;
    if (psk) {
      credential = psk;
    } else {
      try {
        credential = await app.getCredential();
      } catch (error) {
        this.error('Could not create the client certificate', error);
        throw new Error(this.homey.__('errors.cloud_unreachable'));
      }
    }

    // Nothing answered in plaintext: an older appliance may serve only 8888.
    const silent = hint.sct === undefined && advertised.length === 0;
    if (!psk && silent && (await this.answersOnLegacyPort(host, credential))) return { needsToken: true };

    const addedAt = Date.now();
    let identity: ApplianceIdentity;
    try {
      identity = await probe(
        host,
        credential,
        app.hostsAddedBefore(addedAt),
        (message) => this.log(message),
        advertised,
        { quick: pskOnly },
      );
    } catch (error) {
      if (!(error instanceof NoApplianceError)) throw error;
      if (psk) throw new Error(this.homey.__('errors.psk_refused'));
      if (pskOnly) return this.needsPsk(hint, true);
      if (!silent && (await this.answersOnLegacyPort(host, credential))) return { needsToken: true };
      // A certificate that is refused everywhere may mean the device wants a PSK.
      return this.needsPsk(hint, false);
    }
    if (!identity.types.includes(this.type.deviceType)) {
      const actual = identity.types.filter((type) => type.startsWith('oic.d.')).join(', ') || '?';
      throw new Error(
        this.homey.__('errors.wrong_type', { expected: this.homey.__(this.manifest.name), actual }),
      );
    }
    this.log(`Found ${identity.model} at ${host}:${identity.port}`);
    return {
      name: identity.model ? `Samsung ${identity.model}` : this.homey.__(this.manifest.name),
      data: { id: identity.deviceId },
      store: { port: identity.port, addedAt, ...(psk ? { psk } : {}) },
      settings: { host, mfl: identity.mfl },
    };
  }

  /** Whether the 8888 bridge serves at this address, for an appliance type it carries. */
  private async answersOnLegacyPort(host: string, credential: ApplianceCredential): Promise<boolean> {
    if (!Object.values(OCF_TYPES).includes(this.type.deviceType) || !('certPem' in credential)) return false;
    try {
      // Without a token the bridge answers 401; any HTTP answer will do.
      const response = await legacyRequest({
        host,
        port: LEGACY_PORT,
        method: 'GET',
        path: '/devices/0',
        credential,
        timeoutMs: 6000,
      });
      this.log(`${host}:${LEGACY_PORT} answered ${response.status}`);
      return true;
    } catch (error) {
      this.log(`${host}:${LEGACY_PORT}: ${(error as Error).message}`);
      return false;
    }
  }

  private async probeLegacy(host: string, token: string): Promise<object> {
    const app = this.homey.app as unknown as OwnThingsApp;
    const credential = await app.getCredential();
    const client = new LegacyClient({ host, credential, token });
    try {
      await client.readAll();
    } catch (error) {
      if (error instanceof TokenRejectedError) throw new Error(this.homey.__('errors.token_rejected'));
      if (error instanceof LegacyHttpError && error.remoteControlOff) {
        throw new Error(this.homey.__('errors.remote_control_off'));
      }
      this.log(`${host}:${LEGACY_PORT}: ${(error as Error).message}`);
      throw new Error(this.homey.__('errors.no_appliance'));
    }
    const identity = client.identity();
    if (!identity.types.includes(this.type.deviceType)) {
      const actual = identity.types.join(', ') || client.deviceType || '?';
      throw new Error(this.homey.__('errors.wrong_type', { expected: this.homey.__(this.manifest.name), actual }));
    }
    this.log(`Found ${identity.model} at ${host}:${LEGACY_PORT}`);
    return {
      name: identity.model ? `Samsung ${identity.model}` : this.homey.__(this.manifest.name),
      data: { id: identity.deviceId },
      store: { transport: 'legacy', port: LEGACY_PORT, token, addedAt: Date.now() },
      settings: { host, mfl: false },
    };
  }

  /**
   * Take ownership of a factory-reset appliance over OCF, then add it with
   * the app-generated key. The transfer establishes an OwnerPSK and proves
   * it on a PSK session before the appliance is marked owned; we store it as
   * `store.psk`, exactly like a hand-entered key, and re-probe once with it
   * so the ordinary connection path reads the device's identity and type.
   */
  private async probeTakeOwnership(host: string, plaintextPort?: number): Promise<object> {
    const app = this.homey.app as unknown as OwnThingsApp;
    let credential: ApplianceCredential;
    try {
      credential = await app.getCredential();
    } catch (error) {
      this.error('Could not create the client certificate', error);
      throw new Error(this.homey.__('errors.cloud_unreachable'));
    }
    if (!('certPem' in credential)) throw new Error(this.homey.__('errors.cloud_unreachable'));

    const found = Number(plaintextPort);
    const plaintextPorts =
      Number.isInteger(found) && found > 0 && found < 65536
        ? [found, ...PLAINTEXT_PORTS.filter((port) => port !== found)]
        : PLAINTEXT_PORTS;
    const advertised = await advertisedPorts(host, plaintextPorts);
    const securePort = advertised[0];
    if (!securePort) throw new Error(this.homey.__('errors.ownership_no_secure_port'));

    const addedAt = Date.now();
    let psk: PskSecret;
    try {
      const result = await takeOwnership({
        host,
        securePort,
        plaintextPort: plaintextPorts[0],
        credential,
        mfl: true,
        earlierHosts: app.hostsAddedBefore(addedAt),
        log: (message) => this.log(`${host}: ${message}`),
      });
      psk = result.psk;
      this.log(`Took ownership of ${host}; device ${result.deviceUuid}`);
    } catch (error) {
      if (error instanceof OwnershipPreconditionError) {
        throw new Error(this.homey.__(`errors.ownership_${error.reason}`));
      }
      if (error instanceof OwnerKeyRejectedError) {
        // The key check comes before the appliance is marked owned.
        this.error('The appliance did not accept the derived OwnerPSK', error);
        throw new Error(this.homey.__('errors.ownership_key_rejected'));
      }
      this.error('Ownership transfer failed', error);
      throw new Error(this.homey.__('errors.ownership_failed'));
    }

    // Validate the new key and read identity by the ordinary PSK path.
    let identity: ApplianceIdentity;
    try {
      identity = await probe(host, psk, app.hostsAddedBefore(addedAt), (message) => this.log(message), advertised, {});
    } catch (error) {
      if (!(error instanceof NoApplianceError)) throw error;
      this.error('The appliance did not answer with the new key', error);
      throw new Error(this.homey.__('errors.ownership_verify_failed'));
    }
    if (!identity.types.includes(this.type.deviceType)) {
      const actual = identity.types.filter((type) => type.startsWith('oic.d.')).join(', ') || '?';
      throw new Error(this.homey.__('errors.wrong_type', { expected: this.homey.__(this.manifest.name), actual }));
    }
    return {
      name: identity.model ? `Samsung ${identity.model}` : this.homey.__(this.manifest.name),
      data: { id: identity.deviceId },
      store: { port: identity.port, addedAt, psk },
      settings: { host, mfl: identity.mfl },
    };
  }

  private needsPsk(hint: CredentialHint, pskOnly: boolean): NeedsPsk {
    return { needsPsk: true, ownerUuid: hint.ownerUuid, pskOnly };
  }
}
