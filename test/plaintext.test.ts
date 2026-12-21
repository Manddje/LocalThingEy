/**
 * The unauthenticated doxm and directory reads used to pick a credential
 * and a port, against a small CoAP responder on loopback.
 */
import assert from 'node:assert/strict';
import { Socket, createSocket } from 'node:dgram';
import { AddressInfo } from 'node:net';
import { after, test } from 'node:test';

import { Encoder } from 'cbor-x';

import {
  CODE_CONTENT,
  OPT_URI_PATH,
  OPT_URI_QUERY,
  TYPE_ACK,
  encodeMessage,
  optionValues,
  parseMessage,
} from '../lib/protocol/coap';
import { dtlsCredential, normalizePskIdentity, normalizePskKey } from '../lib/protocol/credentials';
import { readCredentialHint, securePorts, suggestsPsk } from '../lib/protocol/plaintext';

const cbor = new Encoder({ useRecords: false, mapsAsObjects: true });
const sockets: Socket[] = [];

after(() => sockets.forEach((socket) => socket.close()));

/** Answer each GET with what `respond` returns for its path and query, piggybacked. */
async function responder(respond: (path: string, query: string[]) => unknown): Promise<number> {
  const socket = createSocket('udp4');
  sockets.push(socket);
  socket.on('message', (data, remote) => {
    const request = parseMessage(data);
    const path = '/' + optionValues(request.options, OPT_URI_PATH).map(String).join('/');
    const query = optionValues(request.options, OPT_URI_QUERY).map(String);
    const body = respond(path, query);
    if (body === undefined) return;
    socket.send(
      encodeMessage({
        type: TYPE_ACK,
        code: CODE_CONTENT,
        mid: request.mid,
        token: request.token,
        payload: cbor.encode(body),
      }),
      remote.port,
      remote.address,
    );
  });
  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve));
  return (socket.address() as AddressInfo).port;
}

test('reads sct and the owner UUID from plaintext doxm', async () => {
  const port = await responder((path) =>
    path === '/oic/sec/doxm' ? { sct: 1, devowneruuid: 'ABCDEF01-2345-6789-ABCD-EF0123456789' } : undefined,
  );
  const hint = await readCredentialHint('127.0.0.1', [port]);
  assert.deepEqual(hint, { sct: 1, ownerUuid: 'abcdef01-2345-6789-abcd-ef0123456789' });
  assert.equal(suggestsPsk(hint), true);
});

test('an unowned or certificate device suggests no PSK', async () => {
  const port = await responder(() => ({ sct: 9, devowneruuid: '00000000-0000-0000-0000-000000000000' }));
  const hint = await readCredentialHint('127.0.0.1', [port]);
  assert.deepEqual(hint, { sct: 9 });
  assert.equal(suggestsPsk(hint), false);
  assert.equal(suggestsPsk({ sct: 8 }), false);
  assert.equal(suggestsPsk({}), false);
});

test('a silent device gives an empty hint, not an error', async () => {
  const port = await responder(() => undefined);
  assert.deepEqual(await readCredentialHint('127.0.0.1', [port]), {});
});

test('finds coaps ports in either discovery format', () => {
  assert.deepEqual(
    securePorts([
      {
        href: '/oic/sec/doxm',
        eps: [{ ep: 'coap://192.168.1.5:5683' }, { ep: 'coaps://192.168.1.5:46060' }, { ep: 'coaps://[fe80::1%25eth0]:46061' }],
      },
    ]),
    [46060, 46061],
  );
  assert.deepEqual(securePorts([{ links: [{ href: '/oic/sec/doxm', p: { bm: 1, sec: true, port: 49154 } }] }]), [49154]);
  assert.deepEqual(securePorts({ href: '/x', eps: [{ ep: 'coaps://u@host:1/path' }] }), []);
});

test('normalizes a PSK and turns it into DTLS options', () => {
  assert.equal(normalizePskIdentity(' {ABCDEF0123456789ABCDEF0123456789} '), 'abcdef01-2345-6789-abcd-ef0123456789');
  assert.throws(() => normalizePskIdentity('00000000-0000-0000-0000-000000000000'), /not a UUID/);
  assert.throws(() => normalizePskIdentity('owner'), /not a UUID/);
  assert.equal(normalizePskKey('00112233 44556677 8899AABB CCDDEEFF'), '00112233445566778899aabbccddeeff');
  assert.throws(() => normalizePskKey('0011'), /32 or 64/);

  const options = dtlsCredential({
    pskIdentity: 'abcdef01-2345-6789-abcd-ef0123456789',
    pskKey: '00112233445566778899aabbccddeeff',
  });
  assert.ok('psk' in options);
  assert.equal(options.psk.identity.toString('hex'), 'abcdef0123456789abcdef0123456789');
  assert.equal(options.psk.key.length, 16);
});
