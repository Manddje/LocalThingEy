/**
 * Find an appliance at an IP address and read what it is.
 */
import {
  ApplianceCredential,
  OcfClient,
  dtlsCredential,
  isPsk,
  localSourcePort,
} from '../protocol';

// Newer firmware answers on 49154 or 49155, older as low as 49153.
export const PROBE_PORTS = [49154, 49155, 49153, 49152, 49156, 49157, 49158, 49159, 49160];
const MFL_PORTS = [49154, 49155];
const MFL_REJOIN_WAIT_MS = 12000;

export interface ApplianceIdentity {
  /** The OCF device id (`di`): stable, and unique per unit. */
  deviceId: string;
  /** Device types, e.g. `oic.d.washer`. */
  types: string[];
  model: string;
  port: number;
  /** The handshake needed `max_fragment_length`. */
  mfl: boolean;
}

export class NoApplianceError extends Error {
  constructor(readonly host: string) {
    super(`No appliance answered at ${host}`);
    this.name = 'NoApplianceError';
  }
}

export async function connect(options: {
  host: string;
  port: number;
  mfl: boolean;
  credential: ApplianceCredential;
  earlierHosts?: readonly string[];
  handshakeTimeoutMs?: number;
}): Promise<OcfClient> {
  const keys = dtlsCredential(options.credential);
  const base = {
    ...keys,
    host: options.host,
    port: options.port,
    maxFragmentLength: options.mfl ? (1024 as const) : undefined,
    handshakeTimeoutMs: options.handshakeTimeoutMs,
  };
  try {
    return await OcfClient.connect({ ...base, localPort: localSourcePort(options.host, options.earlierHosts) });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // The fixed source port is a courtesy to the appliance's peer table.
    // Where it cannot be bound, an ephemeral one still works.
    if (code !== 'EADDRINUSE' && code !== 'EACCES') throw error;
    return OcfClient.connect(base);
  }
}

export async function readIdentity(client: OcfClient): Promise<Omit<ApplianceIdentity, 'port' | 'mfl'>> {
  const device = (await client.device()) as { di?: unknown; rt?: unknown; mnmc?: unknown } | undefined;
  if (!device || typeof device.di !== 'string') throw new Error('The appliance did not report a device id');
  return {
    deviceId: device.di,
    types: Array.isArray(device.rt) ? device.rt.filter((type): type is string => typeof type === 'string') : [],
    model: typeof device.mnmc === 'string' ? device.mnmc : '',
  };
}

/**
 * Try each candidate port with a plain handshake, then the usual two with
 * `max_fragment_length`. Some appliances leave Wi-Fi for seconds after a
 * plain handshake they cannot answer, so the second pass waits first.
 */
export async function probe(
  host: string,
  credential: ApplianceCredential,
  earlierHosts: readonly string[] = [],
  log: (message: string) => void = () => undefined,
  advertised: readonly number[] = [],
  options: { quick?: boolean } = {},
): Promise<ApplianceIdentity> {
  const attempt = async (port: number, mfl: boolean): Promise<ApplianceIdentity | undefined> => {
    let client: OcfClient | undefined;
    try {
      client = await connect({ host, port, mfl, credential, earlierHosts, handshakeTimeoutMs: 6000 });
      return { ...(await readIdentity(client)), port, mfl };
    } catch (error) {
      log(`${host}:${port}${mfl ? ' (mfl)' : ''}: ${(error as Error).message}`);
      return undefined;
    } finally {
      await client?.close().catch(() => undefined);
    }
  };

  // What the appliance advertises comes first; the usual range follows.
  // A quick probe tries only the advertised ports (or the two usual ones),
  // once each, for a device that is not expected to take this credential.
  const ports = options.quick
    ? advertised.length > 0
      ? [...advertised]
      : PROBE_PORTS.slice(0, 2)
    : [...advertised, ...PROBE_PORTS.filter((port) => !advertised.includes(port))];
  for (const port of ports) {
    const found = await attempt(port, false);
    if (found) return found;
  }
  // The fragment-length retry is for certificate chains that overflow a
  // record; a PSK flight is small.
  if (isPsk(credential) || options.quick) throw new NoApplianceError(host);
  await new Promise((resolve) => setTimeout(resolve, MFL_REJOIN_WAIT_MS));
  for (const port of MFL_PORTS) {
    const found = await attempt(port, true);
    if (found) return found;
  }
  throw new NoApplianceError(host);
}
