/**
 * Older appliances on the HTTPS bridge (TCP 8888), from your own computer.
 *
 *   npm run legacy -- <ip> --token [--listen <your-ip>]   get a device token
 *   LT_DEVICE_TOKEN=... npm run legacy -- <ip> [--raw]     read with a token
 *
 * Getting a token: the appliance sends it to this computer on port 8889
 * while you switch on Remote Control (or Smart Control) at the appliance.
 * Allow incoming connections if the firewall asks. Paste the token into the
 * Homey pairing screen.
 */
import { inspect } from 'node:util';

import { LegacyClient } from '../lib/legacy/client';
import { obtainDeviceToken } from '../lib/legacy/token';
import { redact } from '../lib/protocol';
import { credential, flag } from './credential';

async function main(): Promise<void> {
  const host = process.argv[2];
  if (!host || host.startsWith('--')) {
    console.error('Usage: npm run legacy -- <ip> --token [--listen <your-ip>]');
    console.error('       LT_DEVICE_TOKEN=<token> npm run legacy -- <ip> [--raw]');
    process.exit(2);
  }
  const keys = await credential();

  let token = process.env.LT_DEVICE_TOKEN;
  if (process.argv.includes('--token')) {
    console.log('Asking for a device token for 90 seconds.');
    console.log('Switch on Remote Control (or Smart Control) at the appliance now; if it is on, switch it off and on.');
    token = await obtainDeviceToken({
      host,
      credential: keys,
      listenAddress: flag('--listen'),
      log: (message) => console.log(`  ${message}`),
    });
    if (!token) {
      console.error('No token arrived. Check that this computer accepts connections on port 8889, and try again.');
      process.exit(1);
    }
    console.log(`\nDevice token: ${token}\n`);
  }
  if (!token) {
    console.error('Give a token in LT_DEVICE_TOKEN, or get one with --token.');
    process.exit(2);
  }

  const client = new LegacyClient({ host, credential: keys, token });
  const resources = await client.readAll();
  const identity = client.identity();
  console.log(`Type ${client.deviceType ?? '?'} (${identity.types.join(', ') || 'not supported'}), model ${identity.model || '?'}`);
  console.log(inspect(redact(resources), { depth: 6, colors: process.stdout.isTTY, breakLength: 120 }));
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
