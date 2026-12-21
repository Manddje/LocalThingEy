/**
 * Find the appliances on the local network without being told an address.
 *
 * Two questions go out from each network interface, both unauthenticated
 * CoAP on UDP 5683. One is the OCF multicast discovery the SmartThings app
 * itself uses, to 224.0.1.187. The other asks each address of the subnet
 * for `/oic/d` directly, because Wi-Fi drops multicast more readily than
 * unicast. Whatever answers is then asked what it is.
 *
 * Everything found this way is a candidate for the pairing screen, never
 * proof: the device id is read without authentication, and pairing reads it
 * again over DTLS. Multicast stays on the local segment (TTL 1), so an
 * appliance behind a router or on another VLAN is not found. The multicast
 * requests are those of smartthings-local's `ocf_multicast` (MIT).
 */
import { randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';

import { readPlaintext } from '../protocol';
import {
  CF_CBOR,
  CODE_CONTENT,
  METHOD_GET,
  OPT_ACCEPT,
  TYPE_NON,
  classify,
  encodeMessage,
  targetOptions,
} from '../protocol/coap';

/** All OCF nodes (IPv4), and the port multicast discovery is fixed to. */
export const OCF_MULTICAST_GROUP = '224.0.1.187';
export const DISCOVERY_PORT = 5683;

/** `application/vnd.ocf+cbor` (10000), with the OCF 1.0 version option it needs. */
const CF_OCF_CBOR = Buffer.from([0x27, 0x10]);
const OPT_OCF_ACCEPT_VERSION = 2049;
const OCF_VERSION_1_0 = Buffer.from([0x08, 0x00]);

const ROUNDS = 3;
const ROUND_INTERVAL_MS = 1000;
const LISTEN_AFTER_LAST_ROUND_MS = 1500;
const MAX_INTERFACES = 4;
/** A subnet up to a /23 is asked whole; of a larger one, the /24 around our own address. */
const MAX_SWEEP_HOSTS = 510;
const SWEEP_BURST = 16;
const SWEEP_PAUSE_MS = 4;
const MAX_RESPONDERS = 64;
const IDENTITY_TIMEOUT_MS = 1500;
const IDENTITY_PARALLEL = 8;

export interface SearchInterface {
  address: string;
  netmask: string;
}

/** Something that answered a discovery request, and the port it answered from. */
export interface Responder {
  address: string;
  port: number;
}

export interface DiscoveredAppliance {
  host: string;
  /** The plaintext port that answered: often not 5683, and not the DTLS port. */
  plaintextPort: number;
  /** The OCF device id (`di`), read without authentication. */
  deviceId: string;
  /** Device types, e.g. `oic.d.washer`. */
  types: string[];
  /** The name the device gives itself (`n`), or an empty string. */
  name: string;
}

export interface SearchOptions {
  /** Interfaces to search from. Default: every IPv4 interface of this machine. */
  interfaces?: readonly SearchInterface[];
  /** The port to ask. Default 5683. */
  port?: number;
  /** Ask each address of the subnet too. Default true. */
  sweep?: boolean;
  /** Where the multicast requests go. Default the OCF group. */
  group?: string;
  rounds?: number;
  roundIntervalMs?: number;
  listenMs?: number;
  log?: (message: string) => void;
}

const octets = (address: string): number[] => address.split('.').map(Number);
const toNumber = (address: string): number => octets(address).reduce((sum, octet) => sum * 256 + octet, 0);
const toAddress = (value: number): string =>
  [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join('.');
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The IPv4 interfaces an appliance could be behind: not loopback, link-local or point-to-point. */
export function localInterfaces(): SearchInterface[] {
  const found: SearchInterface[] = [];
  for (const addresses of Object.values(networkInterfaces())) {
    for (const { family, internal, address, netmask } of addresses ?? []) {
      if (family !== 'IPv4' || internal || !isIPv4(netmask)) continue;
      if (address.startsWith('169.254.') || netmask === '255.255.255.255') continue;
      if (!found.some((other) => other.address === address)) found.push({ address, netmask });
    }
  }
  return found.slice(0, MAX_INTERFACES);
}

/** The other addresses of an interface's subnet, or of the /24 around it when the subnet is large. */
export function subnetHosts(iface: SearchInterface): string[] {
  if (!isIPv4(iface.address) || !isIPv4(iface.netmask)) return [];
  const own = toNumber(iface.address);
  let mask = toNumber(iface.netmask);
  // A netmask is ones followed by zeros; anything else is not swept.
  const size = 2 ** 32 - mask;
  if ((size & (size - 1)) !== 0) return [];
  if (size - 2 > MAX_SWEEP_HOSTS) mask = 0xffffff00;
  const network = (own & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  const hosts: string[] = [];
  for (let value = network + 1; value < broadcast; value += 1) {
    if (value !== own) hosts.push(toAddress(value));
  }
  return hosts;
}

type RequestKind = 'directory' | 'legacyDirectory' | 'legacyDoxm' | 'device';

/** A non-confirmable GET: multicast requests may not be confirmable (RFC 7252, 8.1). */
function request(kind: RequestKind, mid: number, token: Buffer): Buffer {
  const options = targetOptions(
    kind === 'device'
      ? { path: ['oic', 'd'] }
      : { path: ['oic', 'res'], query: kind === 'legacyDoxm' ? ['rt=oic.r.doxm'] : undefined },
  );
  if (kind === 'directory') {
    options.push({ number: OPT_ACCEPT, value: CF_OCF_CBOR }, { number: OPT_OCF_ACCEPT_VERSION, value: OCF_VERSION_1_0 });
  } else {
    options.push({ number: OPT_ACCEPT, value: CF_CBOR });
  }
  return encodeMessage({ type: TYPE_NON, code: METHOD_GET, mid, token, options });
}

/**
 * The three directory requests that between them every appliance generation
 * answers: OCF 1.0, the older IoTivity form, and that form filtered to the
 * small doxm link for firmware whose whole directory is unusable.
 */
const MULTICAST_KINDS: readonly RequestKind[] = ['directory', 'legacyDirectory', 'legacyDoxm'];

async function searchFrom(
  iface: SearchInterface,
  options: SearchOptions,
  found: Map<string, Responder>,
): Promise<void> {
  const port = options.port ?? DISCOVERY_PORT;
  const rounds = options.rounds ?? ROUNDS;
  const hosts = options.sweep === false ? [] : subnetHosts(iface);
  const tokens = new Set<string>();
  let mid = randomBytes(2).readUInt16BE();
  const socket = createSocket('udp4');
  let failed = false;
  socket.on('error', () => {
    failed = true;
  });

  socket.on('message', (datagram, remote) => {
    if (remote.address === iface.address) return;
    let classified;
    try {
      classified = classify(datagram);
    } catch {
      return;
    }
    const { message } = classified;
    // Only a 2.05 to one of our own requests counts. A directory that needs
    // more blocks still shows who answered, which is all that is asked here.
    if (classified.kind !== 'response' || message.code !== CODE_CONTENT || !message.payload.length) return;
    if (!tokens.has(message.token.toString('hex'))) return;
    if (classified.acknowledgement) socket.send(classified.acknowledgement, remote.port, remote.address);
    const key = `${remote.address}:${remote.port}`;
    if (found.size < MAX_RESPONDERS && !found.has(key)) found.set(key, { address: remote.address, port: remote.port });
  });

  const send = (kind: RequestKind, token: Buffer, address: string): Promise<void> =>
    new Promise((resolve) => {
      if (failed) return resolve();
      // An address nothing routes to fails here; the search goes on.
      socket.send(request(kind, mid, token), port, address, () => resolve());
    });
  const newToken = (): Buffer => {
    const token = randomBytes(8);
    tokens.add(token.toString('hex'));
    return token;
  };

  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(0, iface.address, () => {
        socket.off('error', reject);
        resolve();
      });
    });
    try {
      socket.setMulticastTTL(1);
      socket.setMulticastLoopback(false);
      socket.setMulticastInterface(iface.address);
    } catch {
      // Without multicast the sweep still runs.
    }

    for (let round = 0; round < rounds && !failed; round += 1) {
      if (round) await sleep(options.roundIntervalMs ?? ROUND_INTERVAL_MS);
      for (const kind of MULTICAST_KINDS) {
        // A repeated message id would be dropped as a duplicate.
        mid = (mid + 1) & 0xffff;
        await send(kind, newToken(), options.group ?? OCF_MULTICAST_GROUP);
      }
      mid = (mid + 1) & 0xffff;
      const token = newToken();
      for (let index = 0; index < hosts.length; index += 1) {
        await send('device', token, hosts[index]);
        if (index % SWEEP_BURST === SWEEP_BURST - 1) await sleep(SWEEP_PAUSE_MS);
      }
    }
    await sleep(options.listenMs ?? LISTEN_AFTER_LAST_ROUND_MS);
  } finally {
    await new Promise<void>((resolve) => {
      try {
        socket.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
}

/** Every address and port that answered a discovery request, from all interfaces. */
export async function findResponders(options: SearchOptions = {}): Promise<Responder[]> {
  const found = new Map<string, Responder>();
  const interfaces = options.interfaces ?? localInterfaces();
  await Promise.all(
    interfaces.map((iface) =>
      searchFrom(iface, options, found).catch((error) =>
        options.log?.(`search from ${iface.address} failed: ${(error as Error).message}`),
      ),
    ),
  );
  return [...found.values()];
}

/** `di`, `rt` and `n` from an `/oic/d` body, or undefined when it names no device. */
export function deviceInfo(body: unknown): Pick<DiscoveredAppliance, 'deviceId' | 'types' | 'name'> | undefined {
  const value = Array.isArray(body) ? body[0] : body;
  if (!value || typeof value !== 'object') return undefined;
  const { di, rt, n } = value as { di?: unknown; rt?: unknown; n?: unknown };
  if (typeof di !== 'string' || !di) return undefined;
  return {
    deviceId: di,
    types: Array.isArray(rt) ? rt.filter((type): type is string => typeof type === 'string') : [],
    name: typeof n === 'string' ? n.trim() : '',
  };
}

async function identify(address: string, ports: readonly number[], fallbackPort: number): Promise<DiscoveredAppliance[]> {
  const read = async (port: number): Promise<DiscoveredAppliance | undefined> => {
    try {
      const info = deviceInfo(await readPlaintext(address, '/oic/d', { port, timeoutMs: IDENTITY_TIMEOUT_MS }));
      return info && { host: address, plaintextPort: port, ...info };
    } catch {
      return undefined;
    }
  };
  const found: DiscoveredAppliance[] = [];
  // One at a time: a host can answer from several ports, one per OCF stack
  // it runs, and concurrent reads confuse the firmware.
  for (const port of ports) {
    const appliance = await read(port);
    if (appliance) found.push(appliance);
  }
  if (!found.length && !ports.includes(fallbackPort)) {
    const appliance = await read(fallbackPort);
    if (appliance) found.push(appliance);
  }
  return found;
}

/**
 * Search the local network and say what each device found is. Takes about
 * five seconds. An appliance that is off, or busy with a reconnect, can be
 * missed, so an empty answer does not prove there is none.
 */
export async function discoverAppliances(options: SearchOptions = {}): Promise<DiscoveredAppliance[]> {
  const byAddress = new Map<string, number[]>();
  for (const { address, port } of await findResponders(options)) {
    byAddress.set(address, [...(byAddress.get(address) ?? []), port]);
  }
  options.log?.(`${byAddress.size} address(es) answered the search`);

  const queue = [...byAddress.entries()];
  const appliances: DiscoveredAppliance[] = [];
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      appliances.push(...(await identify(next[0], next[1], options.port ?? DISCOVERY_PORT)));
    }
  };
  await Promise.all(Array.from({ length: IDENTITY_PARALLEL }, worker));

  // One device can answer from two ports, or on two interfaces.
  const unique = new Map<string, DiscoveredAppliance>();
  for (const appliance of appliances) {
    const key = appliance.deviceId.toLowerCase();
    if (!unique.has(key)) unique.set(key, appliance);
  }
  return [...unique.values()].sort((a, b) => toNumber(a.host) - toNumber(b.host));
}

/** IoTivity's wildcard secure socket: it answers on every board, so it never names the appliance's own port. */
const MULTICAST_SECURE_PORT = 5684;

/**
 * Where to reach an appliance that stopped answering, given where the search
 * found its device id and the DTLS ports it advertises there. Undefined when
 * the search did not find it or nothing changed. The answer is a place to
 * try: the connection still checks the device id over DTLS.
 */
export function relocation(
  current: { host: string; port: number },
  found: Pick<DiscoveredAppliance, 'host'> | undefined,
  advertised: readonly number[],
): { host: string; port: number } | undefined {
  if (!found) return undefined;
  // The port it had stays while the appliance still names it, or names none.
  const port = advertised.includes(current.port)
    ? current.port
    : (advertised.find((candidate) => candidate !== MULTICAST_SECURE_PORT) ?? current.port);
  return found.host === current.host && port === current.port ? undefined : { host: found.host, port };
}
