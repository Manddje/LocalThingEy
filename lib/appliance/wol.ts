/**
 * Wake-on-LAN for a TV, whose OCF stack is down while it is off. Wi-Fi wake
 * needs the TV's "Power On with Mobile" setting. Ported from LocalThings'
 * wol.py (MIT).
 */
import { createSocket } from 'node:dgram';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';

const WOL_PORT = 9;
// Wi-Fi drops broadcasts more readily than Ethernet, so more than one.
const WOL_PACKETS = 3;
const WOL_INTERVAL_MS = 250;

export function magicPacket(mac: string): Buffer {
  const digits = mac.trim().toLowerCase().replace(/[:\-.]/g, '');
  if (!/^[0-9a-f]{12}$/.test(digits)) throw new RangeError(`not a MAC address: ${mac}`);
  const address = Buffer.from(digits, 'hex');
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => address)]);
}

/** The directed broadcast of every IPv4 interface, the limited broadcast and the TV's own address. */
export function wolTargets(host: string): string[] {
  const targets = new Set<string>();
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family !== 'IPv4' || address.internal || !address.netmask) continue;
      const ip = address.address.split('.').map(Number);
      const mask = address.netmask.split('.').map(Number);
      targets.add(ip.map((octet, index) => (octet & mask[index]) | (~mask[index] & 255)).join('.'));
    }
  }
  targets.add('255.255.255.255');
  // Unicast can cross a router that still knows the TV's ARP entry.
  if (isIPv4(host)) targets.add(host);
  return [...targets];
}

/** Send each MAC's magic packet to every target, a few times. Resolves with how many went out. */
export async function wake(macs: readonly string[], targets: readonly string[]): Promise<number> {
  const packets = [...new Set(macs)].map(magicPacket);
  const socket = createSocket('udp4');
  let sent = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(0, () => {
        socket.removeListener('error', reject);
        resolve();
      });
    });
    // Later failures come back from each send; unheard, they would stop the app.
    socket.on('error', () => undefined);
    socket.setBroadcast(true);
    for (let round = 0; round < WOL_PACKETS; round += 1) {
      if (round) await new Promise((resolve) => setTimeout(resolve, WOL_INTERVAL_MS));
      for (const packet of packets) {
        for (const target of targets) {
          await new Promise<void>((resolve) =>
            socket.send(packet, WOL_PORT, target, (error) => {
              if (!error) sent += 1;
              resolve();
            }),
          );
        }
      }
    }
  } catch {
    // Nothing went out; the caller reports that.
  } finally {
    try {
      socket.close();
    } catch {
      // It never opened.
    }
  }
  return sent;
}
