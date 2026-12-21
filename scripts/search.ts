/**
 * Search the local network from your own computer, the way the Homey app
 * does when you add a device, and print what answers.
 *
 *   npm run search
 *
 * Nothing is paired and no credential is used: every answer is read without
 * authentication.
 */
import { discoverAppliances, localInterfaces } from '../lib/appliance/discovery';

async function main(): Promise<void> {
  const interfaces = localInterfaces();
  if (!interfaces.length) {
    console.error('This computer has no IPv4 network to search.');
    process.exit(1);
  }
  console.log(`Searching from ${interfaces.map(({ address }) => address).join(', ')} ...`);
  const found = await discoverAppliances({ interfaces, log: (message) => console.log(message) });
  if (!found.length) {
    console.log('Nothing answered. An appliance that is off, or on another network segment, is not found.');
    return;
  }
  for (const { host, plaintextPort, types, name, deviceId } of found) {
    const type = types.filter((entry) => entry.startsWith('oic.d.')).join(', ') || 'no appliance type';
    console.log(`${host.padEnd(15)}  ${type}  ${name || '(no name)'}  id ${deviceId}  (answered from port ${plaintextPort})`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
