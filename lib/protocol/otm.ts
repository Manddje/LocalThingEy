/**
 * OCF ownership transfer: make Homey the owner of a factory-reset Samsung
 * appliance and agree an OwnerPSK with it, without SmartThings and without a
 * cloud account.
 *
 * This is the one place the app writes under `/oic/sec`. It is destructive:
 * it takes the appliance out of SmartThings, and a bad write to a security
 * resource can wedge the appliance's security stack. It is opt-in, and the
 * pairing screen warns about both before it runs.
 *
 * The flow is the manufacturer-certificate Owner Transfer Method (OTM), the
 * standards-based method Samsung appliances advertise (doxm `oxms` includes
 * `2`, `OIC_MANUFACTURER_CERTIFICATE`). It is ported faithfully from the
 * Apache-2.0 IoTivity reference (`ownershiptransfermanager.c`,
 * `oxmmanufacturercert.c`), the canonical OCF implementation, and has NOT
 * been exercised against a real appliance in development. Every wire
 * decision below is the reference's; the assumptions are called out.
 *
 * The OwnerPSK is derived from the OTM DTLS session, identically on both
 * ends, and never travels on the wire: the `/oic/sec/cred` POST carries empty
 * private data. As in the reference, the certificate session ends there: the
 * rest of the sequence (ACL, `owned`, the onboarding state) runs over a new
 * ECDHE-PSK session keyed with the OwnerPSK. That handshake is the proof
 * both ends hold the same key, and it comes before the appliance is marked
 * owned, so a key that does not match leaves it unowned instead of owned by
 * a key nobody has. After a successful transfer the stored result is a
 * `PskSecret` the normal connection path uses unchanged.
 */
import { X509Certificate } from 'node:crypto';

import { Encoder } from 'cbor-x';

import { localSourcePort } from './channel';
import {
  ClientCredential,
  PskSecret,
  dtlsCredential,
  loadCredential,
  normalizePskIdentity,
  uuidFromSubject,
} from './credentials';
import { OcfClient } from './ocf';
import { DoxmState, readDoxmState, writePlaintext } from './plaintext';

const cbor = new Encoder({ useRecords: false, mapsAsObjects: true, variableMapSize: true });

/** `OIC_MANUFACTURER_CERTIFICATE`: the OTM this uses. */
export const MFGCERT_OXM = 2;
/** `GetOxmString(OIC_MANUFACTURER_CERTIFICATE)`, the OwnerPSK derivation label. */
export const MFGCERT_LABEL = 'oic.sec.doxm.mfgcert';
/** `OWNER_PSK_LENGTH_128`: OwnerPSK length in bytes. */
export const OWNER_PSK_LENGTH = 16;
/** `SYMMETRIC_PAIR_WISE_KEY`. */
const CREDTYPE_SYMMETRIC_PAIR_WISE = 1;
/** `PERMISSION_FULL_CONTROL` (CRUDN). */
const PERMISSION_FULL_CONTROL = 31;
/** OCF device-onboarding states (`pstat.dos.s`). */
const DOS_RFPRO = 2;
const DOS_RFNOP = 3;

const OIC_SEC_DOXM = '/oic/sec/doxm';
const OIC_SEC_PSTAT = '/oic/sec/pstat';
const OIC_SEC_CRED = '/oic/sec/cred';
const OIC_SEC_ACL2 = '/oic/sec/acl2';

/** The raw 16 bytes an OCF UUID string stands for. Throws on a non-UUID. */
export function uuidBytes(uuid: string): Buffer {
  return Buffer.from(normalizePskIdentity(uuid).replace(/-/g, ''), 'hex');
}

// -- payload builders (one per POST in the sequence) --------------------------
// Property names and shapes are IoTivity's SVR CBOR encoders; UUIDs are the
// canonical 8-4-4-4-12 text form.

/** Select the ownership-transfer method: plaintext POST to doxm. */
export function selectOxmPayload(oxm: number = MFGCERT_OXM): { oxmsel: number } {
  return { oxmsel: oxm };
}

/** Claim ownership: our UUID as `devowneruuid`. */
export function setOwnerPayload(ownerUuid: string): { devowneruuid: string } {
  return { devowneruuid: ownerUuid };
}

/** Echo the operation mode the device advertised in its pstat. */
export function operationModePayload(om: number): { om: number } {
  return { om };
}

/**
 * The owner credential the appliance stores for us: a pairwise symmetric key
 * subject to our UUID, with EMPTY private data — the appliance fills in the
 * OwnerPSK it derived from the OTM session, so the key is never transmitted.
 */
export function ownerCredPayload(ownerUuid: string): {
  creds: Array<{
    credid: number;
    subjectuuid: string;
    credtype: number;
    privatedata: { encoding: string; data: string };
  }>;
  rowneruuid: string;
} {
  return {
    creds: [
      {
        credid: 1,
        subjectuuid: ownerUuid,
        credtype: CREDTYPE_SYMMETRIC_PAIR_WISE,
        privatedata: { encoding: 'oic.sec.encoding.raw', data: '' },
      },
    ],
    rowneruuid: ownerUuid,
  };
}

/** The owner ACL: one ACE granting us full control of every resource. */
export function ownerAclPayload(ownerUuid: string): object {
  return {
    aclist2: [
      {
        aceid: 1,
        subject: { uuid: ownerUuid },
        resources: [{ href: '*', if: ['*'], rt: ['*'], wc: '*' }],
        permission: PERMISSION_FULL_CONTROL,
      },
    ],
    rowneruuid: ownerUuid,
  };
}

/** Finish ownership on doxm: owned, and us as resource owner. */
export function finalizeDoxmPayload(ownerUuid: string): { owned: true; rowneruuid: string } {
  return { owned: true, rowneruuid: ownerUuid };
}

/** pstat: RFOTM -> RFPRO, clearing the take-owner transfer-method bit. */
export function toRfproPayload(): { dos: { s: number }; tm: number } {
  return { dos: { s: DOS_RFPRO }, tm: 0 };
}

/** pstat: RFPRO -> RFNOP (normal operation). */
export function toRfnopPayload(): { dos: { s: number } } {
  return { dos: { s: DOS_RFNOP } };
}

// -- OwnerPSK derivation ------------------------------------------------------

/** A secure OCF session the ownership sequence drives. `OcfClient` satisfies it. */
export interface SecureOcf {
  read(href: string, options?: { query?: string[]; timeoutMs?: number }): Promise<unknown>;
  write(href: string, value: unknown, options?: { timeoutMs?: number }): Promise<unknown>;
  exportKey(label: string, seed: Buffer, length: number): Buffer;
}

/**
 * The 128-bit OwnerPSK, derived from the OTM session as IoTivity's
 * `CAGenerateOwnerPSK` does: the session's key block is the PRF secret, the
 * method string the label, and the owner and device UUIDs (16 raw bytes
 * each, owner first) the seed. `exportKey` does the session half; the
 * appliance derives the same bytes at its end.
 */
export function deriveOwnerPsk(client: SecureOcf, ownerUuid: string, deviceUuid: string): Buffer {
  const seed = Buffer.concat([uuidBytes(ownerUuid), uuidBytes(deviceUuid)]);
  return client.exportKey(MFGCERT_LABEL, seed, OWNER_PSK_LENGTH);
}

// -- the secure sequence, one function per session (testable) ----------------

export interface SecureProvisionResult {
  deviceUuid: string;
  /** The derived OwnerPSK, lowercase hex. */
  pskKey: string;
}

/**
 * The first authenticated half of ownership transfer, over the OTM
 * (certificate) session: read pstat and echo its operation mode, claim
 * ownership on doxm, read the device UUID, derive the OwnerPSK, and write the
 * owner credential. The appliance derives and stores the same key when it
 * takes that credential, and from then on expects the owner on a PSK session,
 * so the caller closes this one and runs {@link completeOverSession} on a
 * new session keyed with the result. Any non-success answer throws
 * (OcfResponseError from `write`).
 */
export async function claimOverSession(
  client: SecureOcf,
  ownerUuid: string,
  log: (message: string) => void = () => undefined,
): Promise<SecureProvisionResult> {
  log('reading pstat');
  const pstat = (await client.read(OIC_SEC_PSTAT)) as { om?: unknown } | undefined;
  const om = typeof pstat?.om === 'number' ? pstat.om : undefined;
  if (om !== undefined) {
    log(`posting operation mode ${om}`);
    await client.write(OIC_SEC_PSTAT, operationModePayload(om));
  } else {
    log('pstat reported no operation mode; skipping that step');
  }

  log('claiming ownership on doxm');
  await client.write(OIC_SEC_DOXM, setOwnerPayload(ownerUuid));

  const doxm = (await client.read(OIC_SEC_DOXM)) as { deviceuuid?: unknown } | undefined;
  const deviceUuid = normalizePskIdentity(doxm?.deviceuuid);
  log(`device UUID ${deviceUuid}`);

  const ownerPsk = deriveOwnerPsk(client, ownerUuid, deviceUuid);

  log('writing owner credential');
  await client.write(OIC_SEC_CRED, ownerCredPayload(ownerUuid));

  return { deviceUuid, pskKey: ownerPsk.toString('hex') };
}

/**
 * The second half, over a session authenticated with the OwnerPSK: write the
 * owner ACL, mark the device owned, then step it RFOTM -> RFPRO -> RFNOP into
 * normal operation. Nothing here runs unless the PSK handshake succeeded, so
 * the appliance is never marked owned on a key we could not prove we share.
 */
export async function completeOverSession(
  client: Pick<SecureOcf, 'write'>,
  ownerUuid: string,
  log: (message: string) => void = () => undefined,
): Promise<void> {
  log('writing owner ACL');
  await client.write(OIC_SEC_ACL2, ownerAclPayload(ownerUuid));
  log('marking the device owned');
  await client.write(OIC_SEC_DOXM, finalizeDoxmPayload(ownerUuid));
  log('transitioning RFPRO');
  await client.write(OIC_SEC_PSTAT, toRfproPayload());
  log('transitioning RFNOP');
  await client.write(OIC_SEC_PSTAT, toRfnopPayload());
}

/**
 * The OwnerPSK handshake failed after the appliance took the owner
 * credential: the two ends did not derive the same key, or the appliance did
 * not switch to its PSK suite. The appliance has not been marked owned.
 */
export class OwnerKeyRejectedError extends Error {
  constructor(cause: unknown) {
    super(`the appliance did not accept the derived OwnerPSK: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'OwnerKeyRejectedError';
  }
}

// -- orchestrator -------------------------------------------------------------

/** The appliance is in a state ownership transfer cannot start from. */
export class OwnershipPreconditionError extends Error {
  constructor(
    message: string,
    /** A key the pairing screen maps to a translated explanation. */
    readonly reason: 'owned' | 'no_mfgcert' | 'unreachable',
  ) {
    super(message);
    this.name = 'OwnershipPreconditionError';
  }
}

/**
 * Check the plaintext doxm precondition for ownership transfer and throw an
 * {@link OwnershipPreconditionError} the pairing screen can translate: the
 * appliance must be unowned and must advertise the manufacturer-certificate
 * method. Pure, so the refusal path is unit-tested without a device.
 */
export function assertCanTakeOwnership(state: DoxmState): void {
  if (state.owned) {
    throw new OwnershipPreconditionError('the appliance is still owned; reset it to factory first', 'owned');
  }
  if (!state.oxms.includes(MFGCERT_OXM)) {
    throw new OwnershipPreconditionError(
      `the appliance does not offer manufacturer-certificate ownership transfer (oxms ${state.oxms.join(',') || 'none'})`,
      'no_mfgcert',
    );
  }
}

export interface TakeOwnershipOptions {
  host: string;
  /** The coaps (DTLS) port the appliance's doxm is on. */
  securePort: number;
  /** The plaintext CoAP port, for the method-selection write. */
  plaintextPort?: number;
  /** The app's self-signed client certificate, presented during the OTM handshake. */
  credential: ClientCredential;
  mfl?: boolean;
  earlierHosts?: readonly string[];
  log?: (message: string) => void;
}

export interface TakeOwnershipResult {
  deviceUuid: string;
  /** Store this as `store.psk`; the ordinary connection path then works. */
  psk: PskSecret;
}

/**
 * Take ownership of the appliance at `host` and return the OwnerPSK to store.
 *
 * Preconditions are checked first (the device must be unowned and must offer
 * the manufacturer-certificate method), then the method is selected in plain
 * text and an OTM DTLS session is opened with the AES-128-CCM_8 certificate
 * suite. Ownership is claimed and the owner credential written over it; that
 * session is then closed and the transfer is finished over an ECDHE-PSK
 * session keyed with the derived OwnerPSK, from the same source port. An
 * {@link OwnerKeyRejectedError} means that second handshake failed and the
 * appliance was left unowned.
 */
export async function takeOwnership(options: TakeOwnershipOptions): Promise<TakeOwnershipResult> {
  const log = options.log ?? (() => undefined);
  const plaintextPort = options.plaintextPort;
  const ownerUuid = ownerUuidOf(options.credential);

  // Precondition: unowned, and offers manufacturer-certificate OTM.
  let state;
  try {
    state = await readDoxmState(options.host, plaintextPort ? [plaintextPort] : undefined);
  } catch (error) {
    throw new OwnershipPreconditionError(`could not read doxm from ${options.host}: ${(error as Error).message}`, 'unreachable');
  }
  assertCanTakeOwnership(state);

  // Step 1: select the method, in plain text, before any DTLS session.
  log('selecting manufacturer-certificate OTM');
  const selection = await writePlaintext(options.host, OIC_SEC_DOXM, cbor.encode(selectOxmPayload()), {
    port: plaintextPort,
  });
  if (selection.code >> 5 !== 2) {
    throw new Error(`the appliance refused the method selection (${selection.code})`);
  }

  // Open the OTM session with the manufacturer-certificate ciphersuite.
  log(`opening the ownership-transfer session on ${options.host}:${options.securePort}`);
  const endpoint = {
    host: options.host,
    port: options.securePort,
    maxFragmentLength: options.mfl ? (1024 as const) : undefined,
    localPort: localSourcePort(options.host, options.earlierHosts),
    handshakeTimeoutMs: 12000,
  };
  const otm = await OcfClient.connect({ ...loadCredential(options.credential), certSuite: 'ccm8', ...endpoint });
  let claimed: SecureProvisionResult;
  try {
    claimed = await claimOverSession(otm, ownerUuid, log);
  } finally {
    // The reference closes the OTM session here: the appliance now expects
    // the owner on its PSK suite.
    await otm.close().catch(() => undefined);
  }
  const psk: PskSecret = { pskIdentity: ownerUuid, pskKey: claimed.pskKey };

  // Reconnect with the OwnerPSK before anything marks the appliance owned.
  log('reconnecting with the OwnerPSK');
  let owner: OcfClient;
  try {
    owner = await OcfClient.connect({ ...dtlsCredential(psk), ...endpoint });
  } catch (error) {
    throw new OwnerKeyRejectedError(error);
  }
  try {
    await completeOverSession(owner, ownerUuid, log);
  } finally {
    await owner.close().catch(() => undefined);
  }
  return { deviceUuid: claimed.deviceUuid, psk };
}

/** Our owner UUID, read from the subject of the app's client certificate. */
function ownerUuidOf(credential: ClientCredential): string {
  const subject = new X509Certificate(credential.certPem).subject;
  const uuid = uuidFromSubject(subject);
  if (!uuid) throw new Error('the client certificate carries no UUID');
  return normalizePskIdentity(uuid);
}
