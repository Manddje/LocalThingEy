/**
 * Remove account, identity and network data from a resource tree before it
 * leaves the owner's network (a diagnostics file, an issue report).
 *
 * A dump mixes appliance state with sensitive values: an account e-mail, a
 * voice-assistant token, MAC addresses, the serial number, the Wi-Fi name.
 * New models bring data of unknown shape, so values are matched by key name
 * anywhere in the tree, not by the resource they sit in. `/oic/d`'s `di` is
 * kept: it is a random per-unit id that reports are matched by.
 * Ported from LocalThings' `registry/redact.py` (MIT).
 */
export const REDACTED = '**REDACTED**';

const SENSITIVE_SUBSTRINGS = [
  'mac', 'serial', 'token', 'login', 'account', 'email', 'userid', 'deviceid', 'uuid', 'duid',
  'tglogid', 'password', 'secret', 'ssolist', 'tvtomobile', 'ssid', 'pincode',
  'psk', 'keypem', 'privatekey', 'privatedata', 'ipaddr', 'latitude', 'longitude',
];

// Too short for substring rules. `n` is the owner-set device name, `tnn`
// and `cd` the Wi-Fi name and passphrase.
const SENSITIVE_EXACT = new Set([
  'n', 'tnn', 'cd', 'nick', 'groupname', 'mastername', 'masterdi', 'ip', 'location',
  'x.com.samsung.alexa.code_challenge',
  'x.com.samsung.alexa.userprofile',
  'x.com.samsung.networkaudio.name',
  'x.com.samsung.rmd',
  'x.com.samsung.provisioning.sessionid',
  'x.com.samsung.provisioning.laststatus',
  'x.com.samsung.devicelog.connectioninfo',
  'x.com.samsung.devicelog.file.data',
]);

// Matched as the whole key or its tail after "." or "_".
const SENSITIVE_SUFFIXES = ['udn', 'sn', 'dsn', 'city', 'zipcode', 'ipv4', 'ipv6', 'hubeui'];

const CONNECTION_ROW_KEYS = new Set(['name', 'groupname', 'ip']);
const MAC_VALUE = /\b(?:[0-9a-fA-F]{2}[:-]){3,5}[0-9a-fA-F]{2}\b/g;
const EMAIL_VALUE = /[\w.+-]+@(?:[\w-]+\.)+[A-Za-z]{2,}\b/g;

function isSensitiveKey(key: string): boolean {
  const lowered = key.toLowerCase();
  if (SENSITIVE_EXACT.has(lowered)) return true;
  if (SENSITIVE_SUFFIXES.some((s) => lowered === s || lowered.endsWith(`.${s}`) || lowered.endsWith(`_${s}`))) {
    return true;
  }
  return SENSITIVE_SUBSTRINGS.some((s) => lowered.includes(s));
}

/** A copy of `value` with sensitive values replaced, matched by key or shape. */
export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return REDACTED;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const row = 'connectionType' in record;
    const speaker = 'nick' in record;
    return Object.fromEntries(
      Object.entries(record).map(([key, entry]) => {
        const lowered = key.toLowerCase();
        const sensitive =
          isSensitiveKey(key) || (row && CONNECTION_ROW_KEYS.has(lowered)) || (speaker && lowered === 'di');
        return [key, sensitive ? REDACTED : redact(entry)];
      }),
    );
  }
  if (typeof value === 'string') return value.replace(MAC_VALUE, REDACTED).replace(EMAIL_VALUE, REDACTED);
  return value;
}
