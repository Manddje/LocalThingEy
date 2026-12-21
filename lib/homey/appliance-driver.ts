import { isIP } from 'node:net';

import Homey from 'homey';

import type { LocalThingsApp } from '../../app';
import { ApplianceIdentity, NoApplianceError, probe } from '../appliance/pairing';
import { ApplianceType } from '../devices/common';
import {
  ApplianceCredential,
  CredentialHint,
  PskSecret,
  advertisedPorts,
  normalizePskIdentity,
  normalizePskKey,
  readCredentialHint,
  suggestsPsk,
} from '../protocol';

interface ProbeRequest {
  host?: string;
  pskIdentity?: string;
  pskKey?: string;
}

/** Asks the pair view for a pre-shared key, with the owner UUID when doxm has one. */
interface NeedsPsk {
  needsPsk: true;
  ownerUuid?: string;
  /** The device said it takes only a PSK, rather than failing a certificate. */
  pskOnly: boolean;
}

/** Pairing by IP address, shared by every appliance type. */
export abstract class ApplianceDriver extends Homey.Driver {
  protected abstract readonly type: ApplianceType;

  override async onPair(session: Parameters<Homey.Driver['onPair']>[0]): Promise<void> {
    session.setHandler('probe', async (request: ProbeRequest) => this.probe(request ?? {}));
  }

  private async probe(request: ProbeRequest): Promise<object> {
    const app = this.homey.app as unknown as LocalThingsApp;
    const host = String(request.host ?? '').trim();
    if (isIP(host) === 0) throw new Error(this.homey.__('errors.invalid_host'));

    let psk: PskSecret | undefined;
    if (request.pskIdentity || request.pskKey) {
      try {
        psk = { pskIdentity: normalizePskIdentity(request.pskIdentity), pskKey: normalizePskKey(request.pskKey) };
      } catch {
        throw new Error(this.homey.__('errors.invalid_psk'));
      }
    }

    // Plaintext and unauthenticated: which credential to try, and where.
    const [hint, advertised] = await Promise.all([
      psk ? Promise.resolve<CredentialHint>({}) : readCredentialHint(host),
      advertisedPorts(host),
    ]);
    this.log(`${host}: sct=${hint.sct ?? '?'}, advertised ports ${advertised.join(',') || 'none'}`);
    if (!psk && suggestsPsk(hint)) return this.needsPsk(hint, true);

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

    const addedAt = Date.now();
    let identity: ApplianceIdentity;
    try {
      identity = await probe(
        host,
        credential,
        app.hostsAddedBefore(addedAt),
        (message) => this.log(message),
        advertised,
      );
    } catch (error) {
      if (!(error instanceof NoApplianceError)) throw error;
      if (psk) throw new Error(this.homey.__('errors.psk_refused'));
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

  private needsPsk(hint: CredentialHint, pskOnly: boolean): NeedsPsk {
    return { needsPsk: true, ownerUuid: hint.ownerUuid, pskOnly };
  }
}
