import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createServer } from 'node:tls';

import { fetchSamsungUuid, loadCredential, mintSelfSignedCredential, uuidFromSubject } from '../lib/protocol/credentials';
import { localSourcePort } from '../lib/protocol/channel';

const UUID = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0';

test('mints a self-signed leaf that carries the UUID', async () => {
  const now = new Date('2026-12-21T10:00:00Z');
  const credential = await mintSelfSignedCredential(UUID, now);
  const certificate = new X509Certificate(credential.certPem);
  assert.equal(uuidFromSubject(certificate.subject), UUID);
  assert.match(certificate.subject, new RegExp(`CN=urn:uuid:${UUID}`));
  assert.equal(certificate.subject, certificate.issuer);
  assert.ok(certificate.verify(certificate.publicKey));
  assert.equal(new Date(certificate.validFrom).toISOString(), '2026-12-21T10:00:00.000Z');
  assert.equal(new Date(certificate.validTo).toISOString(), '2036-12-21T10:00:00.000Z');

  const loaded = loadCredential(credential);
  assert.equal(loaded.chainDer.length, 1);
  assert.equal(loaded.privateKey.asymmetricKeyType, 'rsa');
});

test('OpenSSL reads the minted certificate', async () => {
  const credential = await mintSelfSignedCredential(UUID);
  const file = join(mkdtempSync(join(tmpdir(), 'lt-cert-')), 'leaf.pem');
  writeFileSync(file, credential.certPem);
  const text = execFileSync('openssl', ['x509', '-in', file, '-noout', '-subject', '-text'], { encoding: 'utf8' });
  assert.match(text, new RegExp(`OU ?= ?uuid:${UUID}`));
  assert.match(text, /sha256WithRSAEncryption/);
  assert.match(text, /Version: 3/);
});

test('uses GeneralizedTime from 2050 on', async () => {
  const credential = await mintSelfSignedCredential(UUID, new Date('2045-06-01T00:00:00Z'));
  assert.equal(new Date(new X509Certificate(credential.certPem).validTo).getUTCFullYear(), 2055);
});

test('reads the UUID from the organizational unit only', () => {
  assert.equal(uuidFromSubject(`C=KR\nO=Samsung\nOU=uuid:${UUID}\nCN=gateway`), UUID);
  assert.equal(uuidFromSubject(`C=KR\nCN=urn:uuid:${UUID}`), undefined);
});

test('derives a stable source port per appliance', () => {
  assert.equal(localSourcePort('192.168.1.42'), 61042);
  assert.equal(localSourcePort('192.168.1.42', ['192.168.1.7']), 61042);
  const moved = localSourcePort('10.0.0.42', ['192.168.1.42']);
  assert.ok(moved >= 61256 && moved < 65536);
  assert.equal(moved, localSourcePort('10.0.0.42', ['192.168.1.42']));
});

test('reads the UUID from a gateway certificate without trusting it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lt-gw-'));
  const cert = join(dir, 'gw.pem');
  const key = join(dir, 'gw.key');
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2',
      '-subj', `/C=KR/O=Samsung Electronics/OU=uuid:${UUID}/CN=gateway`],
    { stdio: 'ignore' },
  );
  const server = createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (socket) => socket.end());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    assert.equal(await fetchSamsungUuid({ host: '127.0.0.1', port }), UUID);
  } finally {
    server.close();
  }
});
