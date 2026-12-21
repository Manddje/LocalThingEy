import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseBatch } from '../lib/protocol/ocf';
import { REDACTED, redact } from '../lib/protocol/redact';

test('redacts by key name and by value shape, and keeps appliance state', () => {
  const out = redact({
    device: { di: 'ce63d8f2', n: 'Wasmachine van Kris', rt: ['oic.d.washer'] },
    device0: {
      '/information/vs/0': { 'x.com.samsung.da.serialNum': 'ABC123', 'x.com.samsung.da.modelNum': 'WW90' },
      '/wirelessinfo/vs/0': { connectedApSsid: 'thuis', note: 'ap aa:bb:cc:dd:ee:ff, mail me@example.com' },
      '/operational/state/vs/0': { state: 'Run', autoLoudness: 1, 'x.com.samsung.tv.sn': 'X' },
      '/sound/vs/0': [{ connectionType: 'bt', name: 'Telefoon', ip: '10.0.0.2', volume: 3 }],
    },
  }) as any;
  assert.equal(out.device.di, 'ce63d8f2');
  assert.equal(out.device.n, REDACTED);
  assert.deepEqual(out.device.rt, ['oic.d.washer']);
  assert.equal(out.device0['/information/vs/0']['x.com.samsung.da.serialNum'], REDACTED);
  assert.equal(out.device0['/information/vs/0']['x.com.samsung.da.modelNum'], 'WW90');
  assert.equal(out.device0['/wirelessinfo/vs/0'].connectedApSsid, REDACTED);
  assert.equal(out.device0['/wirelessinfo/vs/0'].note, `ap ${REDACTED}, mail ${REDACTED}`);
  assert.deepEqual(out.device0['/operational/state/vs/0'], { state: 'Run', autoLoudness: 1, 'x.com.samsung.tv.sn': REDACTED });
  assert.deepEqual(out.device0['/sound/vs/0'][0], { connectionType: 'bt', name: REDACTED, ip: REDACTED, volume: 3 });
});

test('redacts keys, positions and addresses, and MACs written with dashes', () => {
  const secret = { pskKey: 'aa', keyPem: 'x', privatedata: { data: 'c2VjcmV0' }, latitude: 52.37, longitude: 4.89, ip: '192.168.1.23' };
  const out = redact({ ...secret, location: 'Amsterdam', ipAddress: '10.0.0.2', note: 'mac AA-BB-CC-DD-EE-FF', zip: 1 }) as Record<string, unknown>;
  for (const key of [...Object.keys(secret), 'location', 'ipAddress']) assert.equal(out[key], REDACTED, key);
  assert.equal(out.note, `mac ${REDACTED}`);
  assert.equal(out.zip, 1);
});

test('parses a Collection batch in either shape', () => {
  assert.deepEqual(
    parseBatch([
      { rt: ['oic.wk.col'], if: ['oic.if.b'] },
      { href: '/device/0', rep: { rt: ['oic.wk.col'] } },
      { href: '/power/vs/0', rep: { 'x.com.samsung.da.power': 'On' } },
      { href: '/stub/vs/0', rep: { href: '/stub/vs/0' } },
      { href: '/bad', rep: 'text' },
      'noise',
    ]),
    { '/power/vs/0': { 'x.com.samsung.da.power': 'On' }, '/stub/vs/0': { href: '/stub/vs/0' } },
  );
  assert.deepEqual(parseBatch({ href: '/x' }), {});
});
