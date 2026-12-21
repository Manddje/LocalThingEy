import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  BLOCK_SZX,
  Block2Accumulator,
  CF_CBOR,
  CoapMessage,
  METHOD_POST,
  OPT_ACCEPT,
  OPT_BLOCK2,
  OPT_CONTENT_FORMAT,
  OPT_ETAG,
  OPT_SIZE1,
  OPT_URI_PATH,
  TYPE_ACK,
  TYPE_CON,
  TYPE_NON,
  blockFields,
  blockValue,
  buildGet,
  classify,
  encodeMessage,
  formatCode,
  parseMessage,
} from '../lib/protocol/coap';
import { BlockwiseError, MalformedMessageError } from '../lib/protocol/errors';

const hex = (value: string) => Buffer.from(value, 'hex');
const TOKEN = hex('a1b2c3d4');

// Expected bytes come from smartthings-local's Python encoder.
test('encodes requests byte for byte like the reference', () => {
  assert.equal(
    buildGet({
      type: TYPE_CON,
      mid: 0x1234,
      token: TOKEN,
      target: { path: ['oic', 'res'], query: ['rt=oic.wk.d'] },
    }).toString('hex'),
    '44011234a1b2c3d4b36f6963037265734b72743d6f69632e776b2e64213c',
  );
  assert.equal(
    buildGet({
      type: TYPE_CON,
      mid: 0xffff,
      token: TOKEN,
      target: { path: ['device', '0'] },
      blockNumber: 17,
      blockSzx: 5,
    }).toString('hex'),
    '4401ffffa1b2c3d4b66465766963650130613c620115',
  );
  assert.equal(
    encodeMessage({
      type: TYPE_CON,
      code: METHOD_POST,
      mid: 7,
      token: hex('0102030405060708'),
      options: [
        { number: OPT_URI_PATH, value: Buffer.from('power') },
        { number: OPT_URI_PATH, value: Buffer.from('vs') },
        { number: OPT_URI_PATH, value: Buffer.from('0') },
        { number: OPT_CONTENT_FORMAT, value: CF_CBOR },
        { number: OPT_ACCEPT, value: CF_CBOR },
      ],
      payload: hex('a1617801'),
    }).toString('hex'),
    '480200070102030405060708b5706f7765720276730130113c513cffa1617801',
  );
});

test('encodes extended option deltas and lengths, and reads them back', () => {
  const options = [
    { number: OPT_URI_PATH, value: Buffer.alloc(300, 'x') },
    { number: OPT_SIZE1, value: hex('0100') },
    { number: 2000, value: Buffer.alloc(14, 'y') },
  ];
  const encoded = encodeMessage({ type: TYPE_NON, code: 0x45, mid: 1, options, payload: Buffer.from('p') });
  assert.equal(encoded.subarray(0, 7).toString('hex'), '50450001be001f');
  assert.equal(encoded.subarray(307).toString('hex'), 'd2240100ed0687017979797979797979797979797979ff70');
  const parsed = parseMessage(encoded);
  assert.deepEqual(parsed.options, options);
  assert.equal(parsed.payload.toString(), 'p');
  assert.equal(parsed.code, 0x45);
});

test('block option values match the reference', () => {
  const cases: Array<[number, boolean, number, string]> = [
    [0, false, 6, '06'],
    [1, true, 6, '1e'],
    [15, true, 2, 'fa'],
    [16, false, 6, '0106'],
    [4096, true, 0, '010008'],
    [65536, true, 6, '10000e'],
  ];
  for (const [num, more, szx, expected] of cases) {
    assert.equal(blockValue(num, more, szx).toString('hex'), expected);
    assert.deepEqual(blockFields(hex(expected)), { num, more, szx });
  }
  assert.deepEqual(blockFields(Buffer.alloc(0)), { num: 0, more: false, szx: 0 });
});

test('refuses malformed datagrams', () => {
  for (const bad of ['', '44', '840100', '4f010001', '44010001a1b2c3', '40010001ff', '40010001d0', '40010001f0', '4001000131']) {
    assert.throws(() => parseMessage(hex(bad)), MalformedMessageError, bad);
  }
});

test('classifies empty ACK, reset and confirmable responses', () => {
  assert.equal(classify(encodeMessage({ type: TYPE_ACK, code: 0, mid: 9 })).kind, 'empty_ack');
  assert.equal(classify(hex('70000009')).kind, 'reset');
  const con = classify(encodeMessage({ type: TYPE_CON, code: 0x45, mid: 0x0102, token: TOKEN }));
  assert.equal(con.kind, 'response');
  assert.equal(con.acknowledgement?.toString('hex'), '60000102');
  assert.throws(() => classify(hex('6100000901')), MalformedMessageError);
  assert.equal(formatCode(0x84), '4.04');
});

function block(num: number, more: boolean, szx: number, size: number, extra: CoapMessage['options'] = []): CoapMessage {
  return {
    type: TYPE_ACK,
    code: 0x45,
    mid: num,
    token: TOKEN,
    options: [{ number: OPT_BLOCK2, value: blockValue(num, more, szx) }, ...extra],
    payload: Buffer.alloc(size, num + 1),
  };
}

test('reassembles a block-wise response and ignores duplicates', () => {
  const accumulator = new Block2Accumulator(TOKEN);
  assert.equal(accumulator.szx, BLOCK_SZX);
  assert.equal(accumulator.add(block(0, true, 6, 1024)), 'continue');
  assert.equal(accumulator.expectedNumber, 1);
  assert.equal(accumulator.add(block(0, true, 6, 1024)), 'duplicate');
  assert.equal(accumulator.add(block(1, true, 6, 1024)), 'continue');
  assert.equal(accumulator.add(block(2, false, 6, 10)), 'complete');
  assert.equal(accumulator.payload.length, 2058);
  assert.equal(accumulator.code, 0x45);
});

test('accepts a downward block size change and renumbers', () => {
  const accumulator = new Block2Accumulator(TOKEN);
  // 1024 bytes of payload while advertising 512-byte blocks for the next request.
  assert.equal(accumulator.add(block(0, true, 5, 1024)), 'continue');
  assert.equal(accumulator.szx, 5);
  assert.equal(accumulator.expectedNumber, 2);
  assert.equal(accumulator.add(block(2, false, 5, 100)), 'complete');
  assert.throws(() => {
    const up = new Block2Accumulator(TOKEN);
    up.add(block(0, true, 4, 256));
    up.add(block(1, true, 5, 512));
  }, BlockwiseError);
});

test('refuses gaps, conflicting ETags and oversize transfers', () => {
  const gap = new Block2Accumulator(TOKEN);
  gap.add(block(0, true, 6, 1024));
  assert.throws(() => gap.add(block(2, false, 6, 10)), BlockwiseError);

  const etag = new Block2Accumulator(TOKEN);
  etag.add(block(0, true, 6, 1024, [{ number: OPT_ETAG, value: hex('01') }]));
  assert.throws(() => etag.add(block(1, false, 6, 10, [{ number: OPT_ETAG, value: hex('02') }])), BlockwiseError);

  const capped = new Block2Accumulator(TOKEN, 2);
  capped.add(block(0, true, 6, 1024));
  assert.throws(() => capped.add(block(1, true, 6, 1024)), BlockwiseError);

  assert.throws(() => new Block2Accumulator(TOKEN).add({ ...block(0, false, 6, 1), token: hex('00') }), BlockwiseError);
});

test('an error response replaces the blocks before it', () => {
  const accumulator = new Block2Accumulator(TOKEN);
  accumulator.add(block(0, true, 6, 1024));
  const error: CoapMessage = { type: TYPE_ACK, code: 0x84, mid: 5, token: TOKEN, options: [], payload: Buffer.from('nope') };
  assert.equal(accumulator.add(error), 'complete');
  assert.equal(accumulator.code, 0x84);
  assert.equal(accumulator.payload.toString(), 'nope');
});
