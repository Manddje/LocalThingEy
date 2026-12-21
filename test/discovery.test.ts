/**
 * The network search, against small CoAP responders on loopback. Loopback
 * carries no multicast, so these exercise the subnet sweep and the identity
 * reads; the multicast requests are checked as bytes.
 */
import assert from 'node:assert/strict';
import { Socket, createSocket } from 'node:dgram';
import { AddressInfo } from 'node:net';
import { after, test } from 'node:test';

import { Encoder } from 'cbor-x';

import { deviceInfo, discoverAppliances, findResponders, relocation, subnetHosts } from '../lib/appliance/discovery';
import {
  CODE_CONTENT,
  OPT_BLOCK2,
  OPT_URI_PATH,
  TYPE_NON,
  blockValue,
  encodeMessage,
  optionValues,
  parseMessage,
} from '../lib/protocol/coap';

const cbor = new Encoder({ useRecords: false, mapsAsObjects: true });
const sockets: Socket[] = [];

after(() => sockets.forEach((socket) => socket.close()));

async function bound(address: string, port = 0): Promise<Socket> {
  const socket = createSocket('udp4');
  sockets.push(socket);
  await new Promise<void>((resolve) => socket.bind(port, address, resolve));
  return socket;
}

/**
 * An appliance at `address`: it hears requests on one port and answers from
 * another, as the real ones do, and serves reads on the port it answers from.
 */
async function appliance(address: string, port: number, device: unknown): Promise<number> {
  const listener = await bound(address, port);
  const answerer = await bound(address);
  const serve = (data: Buffer, remote: { port: number; address: string }) => {
    const request = parseMessage(data);
    const path = '/' + optionValues(request.options, OPT_URI_PATH).map(String).join('/');
    const reply =
      path === '/oic/d'
        ? { payload: cbor.encode(device) }
        : path === '/oic/res'
          ? // The first block of a directory too long for one datagram.
            { payload: Buffer.alloc(1024, 0x61), options: [{ number: OPT_BLOCK2, value: blockValue(0, true, 6) }] }
          : undefined;
    if (!reply) return;
    answerer.send(
      encodeMessage({ type: TYPE_NON, code: CODE_CONTENT, mid: request.mid, token: request.token, ...reply }),
      remote.port,
      remote.address,
    );
  };
  listener.on('message', serve);
  answerer.on('message', serve);
  return (answerer.address() as AddressInfo).port;
}

/** A port nothing else on loopback is using, the same on every 127.0.0.x address. */
async function freePort(): Promise<number> {
  const socket = createSocket('udp4');
  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve));
  const { port } = socket.address() as AddressInfo;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}

const quick = { rounds: 2, roundIntervalMs: 50, listenMs: 300 };
const loopback = { address: '127.0.0.1', netmask: '255.255.255.248' };

test('lists the other addresses of a subnet, and only a /24 of a large one', () => {
  assert.deepEqual(subnetHosts({ address: '192.168.1.2', netmask: '255.255.255.252' }), ['192.168.1.1']);
  const home = subnetHosts({ address: '192.168.1.10', netmask: '255.255.255.0' });
  assert.equal(home.length, 253);
  assert.equal(home[0], '192.168.1.1');
  assert.equal(home.at(-1), '192.168.1.254');
  assert.ok(!home.includes('192.168.1.10'));
  assert.equal(subnetHosts({ address: '10.0.2.10', netmask: '255.255.254.0' }).length, 509);

  const large = subnetHosts({ address: '10.20.30.40', netmask: '255.0.0.0' });
  assert.equal(large.length, 253);
  assert.equal(large[0], '10.20.30.1');

  assert.deepEqual(subnetHosts({ address: '192.168.1.10', netmask: '255.255.255.255' }), []);
  assert.deepEqual(subnetHosts({ address: '192.168.1.10', netmask: '255.0.255.0' }), []);
});

test('reads a device id, types and name from /oic/d', () => {
  assert.deepEqual(deviceInfo({ di: 'abc', rt: ['oic.wk.d', 'oic.d.washer', 7], n: ' Washer ' }), {
    deviceId: 'abc',
    types: ['oic.wk.d', 'oic.d.washer'],
    name: 'Washer',
  });
  assert.deepEqual(deviceInfo([{ di: 'abc' }]), { deviceId: 'abc', types: [], name: '' });
  assert.equal(deviceInfo({ rt: ['oic.d.washer'] }), undefined);
  assert.equal(deviceInfo('no'), undefined);
});

test('finds appliances on the subnet and says what they are', async () => {
  const port = await freePort();
  const washerPort = await appliance('127.0.0.2', port, {
    di: '11111111-1111-1111-1111-111111111111',
    rt: ['oic.wk.d', 'oic.d.washer'],
    n: 'Samsung Washer',
  });
  await appliance('127.0.0.4', port, { di: '22222222-2222-2222-2222-222222222222', rt: ['oic.wk.d', 'oic.d.tv'] });
  // Something on 5683 that is no OCF device says nothing useful.
  const stranger = await bound('127.0.0.3', port);
  stranger.on('message', (data, remote) => stranger.send(Buffer.from('hello'), remote.port, remote.address));

  const found = await discoverAppliances({ ...quick, interfaces: [loopback], port });
  assert.deepEqual(found, [
    {
      host: '127.0.0.2',
      plaintextPort: washerPort,
      deviceId: '11111111-1111-1111-1111-111111111111',
      types: ['oic.wk.d', 'oic.d.washer'],
      name: 'Samsung Washer',
    },
    {
      host: '127.0.0.4',
      plaintextPort: found[1]?.plaintextPort,
      deviceId: '22222222-2222-2222-2222-222222222222',
      types: ['oic.wk.d', 'oic.d.tv'],
      name: '',
    },
  ]);
});

test('multicast requests are well formed, and a long directory still counts as an answer', async () => {
  const port = await freePort();
  const answerPort = await appliance('127.0.0.5', port, { di: 'x' });
  const requests: string[] = [];
  sockets.at(-2)?.on('message', (data) => {
    const { type, options } = parseMessage(data);
    assert.equal(type, TYPE_NON);
    requests.push(options.map(({ number, value }) => `${number}=${number === 11 || number === 15 ? value : value.toString('hex')}`).join(' '));
  });
  // The group replaced by the appliance's own address, and no sweep.
  const found = await findResponders({ ...quick, rounds: 1, interfaces: [loopback], port, sweep: false, group: '127.0.0.5' });
  assert.deepEqual(found, [{ address: '127.0.0.5', port: answerPort }]);
  assert.deepEqual(requests, [
    '11=oic 11=res 17=2710 2049=0800',
    '11=oic 11=res 17=3c',
    '11=oic 11=res 15=rt=oic.r.doxm 17=3c',
  ]);
});

test('one device answering twice is listed once', async () => {
  const port = await freePort();
  const device = { di: 'AAAAAAAA-0000-0000-0000-000000000000', rt: ['oic.d.dryer'] };
  await appliance('127.0.0.2', port, device);
  await appliance('127.0.0.6', port, { ...device, di: device.di.toLowerCase() });
  const found = await discoverAppliances({ ...quick, interfaces: [loopback], port });
  assert.equal(found.length, 1);
  assert.equal(found[0].host, '127.0.0.2');
});

test('an empty network gives an empty list, and a bad interface no error', async () => {
  const port = await freePort();
  assert.deepEqual(await findResponders({ ...quick, interfaces: [loopback], port }), []);
  const messages: string[] = [];
  assert.deepEqual(
    await findResponders({ ...quick, interfaces: [{ address: '203.0.113.9', netmask: '255.255.255.0' }], port, log: (m) => messages.push(m) }),
    [],
  );
  assert.equal(messages.length, 1);
});

test('follows an appliance to a new address or port, and otherwise stays put', () => {
  const current = { host: '192.168.1.23', port: 49154 };
  // Not found, or found where it was with the port it had.
  assert.equal(relocation(current, undefined, [49155]), undefined);
  assert.equal(relocation(current, { host: '192.168.1.23' }, [49154]), undefined);
  assert.equal(relocation(current, { host: '192.168.1.23' }, []), undefined);
  // A new DHCP lease.
  assert.deepEqual(relocation(current, { host: '192.168.1.77' }, [49154]), { host: '192.168.1.77', port: 49154 });
  assert.deepEqual(relocation(current, { host: '192.168.1.77' }, []), { host: '192.168.1.77', port: 49154 });
  // A restart moved the port; the wildcard port is never taken for it.
  assert.deepEqual(relocation(current, { host: '192.168.1.23' }, [5684, 49155]), { host: '192.168.1.23', port: 49155 });
  assert.equal(relocation(current, { host: '192.168.1.23' }, [5684]), undefined);
  assert.equal(relocation(current, { host: '192.168.1.23' }, [49155, 49154]), undefined);
});
