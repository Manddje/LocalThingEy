/**
 * The AES-128-CCM_8 record transform the manufacturer-certificate ownership
 * -transfer suite uses. The full handshake is exercised against openssl in
 * dtls.test.ts (a socket, so not in this sandbox); here the AEAD itself is
 * checked without I/O: a client's protected record decrypts at the server,
 * and tampering or a wrong sequence number is rejected.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';

import { Ccm8Transform } from '../lib/protocol/dtls';

// Two endpoints of one session: the server's decrypt keys are the client's
// encrypt keys, so the 40-byte key blocks are mirror images.
const clientKey = randomBytes(16);
const serverKey = randomBytes(16);
const clientSalt = randomBytes(4);
const serverSalt = randomBytes(4);
const client = new Ccm8Transform(Buffer.concat([clientKey, serverKey, clientSalt, serverSalt]));
const server = new Ccm8Transform(Buffer.concat([serverKey, clientKey, serverSalt, clientSalt]));

test('a protected record carries an 8-byte explicit nonce and an 8-byte tag', () => {
  const payload = Buffer.from('oic.sec');
  const record = client.protect(1, 42, 23, payload);
  assert.equal(record.length, 8 + payload.length + 8);
});

test('the server decrypts what the client protects', () => {
  const payload = randomBytes(200);
  const record = client.protect(1, 7, 23, payload);
  const opened = server.unprotect(1, 7, 23, record);
  assert.ok(opened && opened.equals(payload));
});

test('a tampered tag is rejected', () => {
  const record = client.protect(1, 8, 23, Buffer.from('hello'));
  record[record.length - 1] ^= 0xff;
  assert.equal(server.unprotect(1, 8, 23, record), undefined);
});

test('a record opened with the wrong sequence number fails the AAD', () => {
  const record = client.protect(1, 9, 23, Buffer.from('hello'));
  assert.equal(server.unprotect(1, 10, 23, record), undefined);
});

test('a truncated record is rejected rather than throwing', () => {
  assert.equal(server.unprotect(1, 9, 23, Buffer.alloc(4)), undefined);
});
