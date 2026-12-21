/**
 * Connect to one appliance from your own computer and print what it reports.
 *
 *   npm run probe -- <ip> [--port 49154] [--mfl] [--dump] [--observe <href>] [--read <href>]
 *                         [--psk-identity <uuid>]   (key in the LT_PSK_KEY environment variable)
 *
 * The first run reads a public identifier from Samsung's cloud (no account)
 * and stores a client certificate in `.probe/`, which later runs reuse.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from 'node:util';

import {
  ClientCredential,
  OcfClient,
  advertisedPorts,
  dtlsCredential,
  fetchSamsungUuid,
  readCredentialHint,
  localSourcePort,
  mintSelfSignedCredential,
  redact,
} from '../lib/protocol';

const PREFERRED_PORTS = [49154, 49155, 49153, 49152, 49156, 49157, 49158, 49159, 49160];
const STORE = join(process.cwd(), '.probe');

async function credential(): Promise<ClientCredential> {
  const file = join(STORE, 'credential.json');
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as ClientCredential;
  } catch {
    console.log('Reading the UUID from Samsung (one time, no account)...');
    const uuid = await fetchSamsungUuid();
    const minted = await mintSelfSignedCredential(uuid);
    mkdirSync(STORE, { recursive: true });
    writeFileSync(file, JSON.stringify(minted), { mode: 0o600 });
    return minted;
  }
}

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const host = process.argv[2];
  if (!host || host.startsWith('--')) {
    console.error(
      'Usage: npm run probe -- <ip> [--port N] [--mfl] [--dump] [--observe <href>] [--read <href>] [--psk-identity <uuid>]',
    );
    process.exit(2);
  }
  const [hint, advertised] = await Promise.all([readCredentialHint(host), advertisedPorts(host)]);
  console.log(
    `Plaintext doxm: sct=${hint.sct ?? '?'}${hint.ownerUuid ? `, owner ${hint.ownerUuid}` : ''}; ` +
      `advertised ports: ${advertised.join(', ') || 'none'}`,
  );
  const pskIdentity = flag('--psk-identity');
  const pskKey = process.env.LT_PSK_KEY;
  if (pskIdentity && !pskKey) {
    console.error('Put the PSK key in the LT_PSK_KEY environment variable, not on the command line.');
    process.exit(2);
  }
  const keys = dtlsCredential(pskIdentity ? { pskIdentity, pskKey: pskKey as string } : await credential());
  const ports = flag('--port')
    ? [Number(flag('--port'))]
    : [...advertised, ...PREFERRED_PORTS.filter((port) => !advertised.includes(port))];
  const maxFragmentLength = process.argv.includes('--mfl') ? 1024 : undefined;

  let client: OcfClient | undefined;
  for (const port of ports) {
    process.stdout.write(`Handshake with ${host}:${port} ... `);
    try {
      client = await OcfClient.connect({
        ...keys,
        host,
        port,
        maxFragmentLength,
        localPort: localSourcePort(host),
        handshakeTimeoutMs: ports.length > 1 ? 6000 : 12000,
      });
      console.log('ok');
      break;
    } catch (error) {
      console.log((error as Error).message);
    }
  }
  if (!client) {
    console.error('No port completed a handshake. Try --mfl, or --port with the port your appliance uses.');
    process.exit(1);
  }

  const show = (label: string, value: unknown) =>
    console.log(`\n${label}\n${inspect(value, { depth: 8, colors: process.stdout.isTTY })}`);
  try {
    show('/oic/d', await client.device());
    show('/oic/p', await client.platform());
    const links = await client.resources();
    show('/oic/res', links.map((link) => `${link.href}  ${(link.rt ?? []).join(',')}`));


    if (process.argv.includes('--dump')) {
      // Everything the appliance reports, with personal and network details
      // removed, in a file that is safe to share.
      const dump = redact({
        device: await client.device(),
        platform: await client.platform(),
        links,
        device0: await client.readBatch('/device/0'),
      }) as { device0: Record<string, unknown> };
      const file = join(STORE, `dump-${host}.json`);
      writeFileSync(file, JSON.stringify(dump, null, 2));
      console.log(`\nWrote ${Object.keys(dump.device0).length} resources from /device/0 to ${file}`);
    }

    const read = flag('--read');
    if (read) show(read, await client.read(read));

    const observe = flag('--observe');
    if (observe) {
      client.onChange = (change) => show(`change on ${change.href}`, change.value);
      await client.observe(observe);
      console.log(`\nObserving ${observe}. Change something on the appliance; Ctrl+C stops.`);
      await new Promise<void>((resolve) => process.once('SIGINT', resolve));
    }
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
