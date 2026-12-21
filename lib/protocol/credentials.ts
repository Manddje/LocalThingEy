/**
 * The client credential an appliance accepts: an X.509 leaf whose subject
 * carries Samsung's cloud UUID.
 *
 * The appliance finds the peer identity by searching the subject for
 * `uuid:`, and the AC14K_M generation authorizes that UUID against its ACL
 * without validating who signed the certificate. So a leaf that signs itself
 * completes the handshake, and no account, login or CA material is needed.
 * Ported from LocalThings' config flow (MIT).
 */
import {
  KeyObject,
  X509Certificate,
  createPrivateKey,
  generateKeyPair,
  randomBytes,
  sign,
} from 'node:crypto';
import { connect } from 'node:tls';
import { promisify } from 'node:util';

export const SAMSUNG_CLOUD_HOST = 'connect-v2.samsungiotcloud.com';

const UUID_RE = /uuid:([0-9a-f-]+)/i;
const generateKeyPairAsync = promisify(generateKeyPair);

export interface ClientCredential {
  /** The leaf certificate, PEM. */
  certPem: string;
  /** The leaf's private key, PKCS#8 PEM. Store it as a secret. */
  keyPem: string;
}

/**
 * Read the UUID from the subject of Samsung's cloud gateway certificate.
 *
 * This is the only time the cloud is contacted, and it uses no account.
 * Verification is off because the chain ends in a self-signed certificate
 * and only the subject is read; nothing is trusted on the strength of it.
 */
export function fetchSamsungUuid(
  options: { host?: string; port?: number; timeoutMs?: number } = {},
): Promise<string> {
  const host = options.host ?? SAMSUNG_CLOUD_HOST;
  return new Promise((resolve, reject) => {
    const socket = connect({
      host,
      port: options.port ?? 443,
      servername: host,
      rejectUnauthorized: false,
      timeout: options.timeoutMs ?? 15000,
    });
    const finish = (error: Error | undefined, uuid?: string) => {
      socket.destroy();
      if (error || !uuid) reject(error ?? new Error('no UUID'));
      else resolve(uuid);
    };
    socket.once('secureConnect', () => {
      const certificate = socket.getPeerX509Certificate();
      if (!certificate) return finish(new Error(`No certificate received from ${host}`));
      const uuid = uuidFromSubject(certificate.subject);
      if (!uuid) return finish(new Error(`UUID not found in ${host} certificate subject`));
      finish(undefined, uuid);
    });
    socket.once('timeout', () => finish(new Error(`Timed out connecting to ${host}`)));
    socket.once('error', (error) => finish(error));
  });
}

/** The UUID in a certificate subject's organizational unit, if any. */
export function uuidFromSubject(subject: string): string | undefined {
  for (const line of subject.split('\n')) {
    if (!line.startsWith('OU=')) continue;
    const match = UUID_RE.exec(line);
    if (match) return match[1];
  }
  return undefined;
}

/** Mint an RSA-2048 leaf that signs itself, keyed to the UUID. Valid 10 years. */
export async function mintSelfSignedCredential(
  uuid: string,
  now: Date = new Date(),
): Promise<ClientCredential> {
  if (!/^[0-9a-f-]{8,64}$/i.test(uuid)) throw new Error('uuid is not a UUID');
  const { publicKey, privateKey } = await generateKeyPairAsync('rsa', {
    modulusLength: 2048,
    publicExponent: 0x10001,
  });
  const notAfter = new Date(now);
  notAfter.setUTCFullYear(notAfter.getUTCFullYear() + 10);

  const name = subjectName(uuid);
  const signatureAlgorithm = seq(oid(OID_SHA256_WITH_RSA), Buffer.from([0x05, 0x00]));
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x01; // positive, and no leading zero byte
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))), // v3
    tlv(0x02, serial),
    signatureAlgorithm,
    name, // issuer: itself
    seq(time(now), time(notAfter)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const signature = sign('sha256', tbs, privateKey);
  const der = seq(tbs, signatureAlgorithm, tlv(0x03, Buffer.concat([Buffer.from([0]), signature])));

  return {
    certPem: new X509Certificate(der).toString(),
    keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  };
}

/** Parse a stored credential into what the DTLS engine takes. */
export function loadCredential(credential: ClientCredential): {
  chainDer: Buffer[];
  privateKey: KeyObject;
} {
  const blocks = credential.certPem.match(
    /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g,
  );
  if (!blocks) throw new Error('credential holds no certificate');
  return {
    chainDer: blocks.map((pem) => new X509Certificate(pem).raw),
    privateKey: createPrivateKey(credential.keyPem),
  };
}

// -- minimal DER ----------------------------------------------------------

const OID_SHA256_WITH_RSA = [1, 2, 840, 113549, 1, 1, 11];
const OID_COUNTRY = [2, 5, 4, 6];
const OID_ORGANIZATION = [2, 5, 4, 10];
const OID_ORGANIZATIONAL_UNIT = [2, 5, 4, 11];
const OID_COMMON_NAME = [2, 5, 4, 3];
const TAG_PRINTABLE_STRING = 0x13;
const TAG_UTF8_STRING = 0x0c;

function tlv(tag: number, value: Buffer): Buffer {
  let length: Buffer;
  if (value.length < 0x80) {
    length = Buffer.from([value.length]);
  } else {
    const bytes: number[] = [];
    for (let rest = value.length; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest & 0xff);
    length = Buffer.from([0x80 | bytes.length, ...bytes]);
  }
  return Buffer.concat([Buffer.from([tag]), length, value]);
}

function seq(...items: Buffer[]): Buffer {
  return tlv(0x30, Buffer.concat(items));
}

function oid(arcs: number[]): Buffer {
  const bytes = [arcs[0] * 40 + arcs[1]];
  for (const arc of arcs.slice(2)) {
    const group = [arc & 0x7f];
    for (let rest = arc >> 7; rest > 0; rest >>= 7) group.unshift((rest & 0x7f) | 0x80);
    bytes.push(...group);
  }
  return tlv(0x06, Buffer.from(bytes));
}

function attribute(type: number[], tag: number, value: string): Buffer {
  return tlv(0x31, seq(oid(type), tlv(tag, Buffer.from(value, 'utf8'))));
}

/**
 * The subject an appliance authenticates by. Only the `uuid:` token is
 * load-bearing; country and organization mirror Samsung's own leaf.
 */
function subjectName(uuid: string): Buffer {
  return seq(
    attribute(OID_COUNTRY, TAG_PRINTABLE_STRING, 'KR'),
    attribute(OID_ORGANIZATION, TAG_UTF8_STRING, 'Samsung Electronics'),
    attribute(OID_ORGANIZATIONAL_UNIT, TAG_UTF8_STRING, `uuid:${uuid}`),
    attribute(OID_COMMON_NAME, TAG_UTF8_STRING, `urn:uuid:${uuid}`),
  );
}

/** UTCTime through 2049, GeneralizedTime after (RFC 5280 4.1.2.5). */
function time(date: Date): Buffer {
  const iso = date.toISOString(); // 2026-12-21T10:09:00.000Z
  const compact = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
  return date.getUTCFullYear() < 2050
    ? tlv(0x17, Buffer.from(compact.slice(2)))
    : tlv(0x18, Buffer.from(compact));
}
