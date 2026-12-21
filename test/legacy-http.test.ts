/**
 * The 8888 bridge end to end, against a local stand-in that behaves as the
 * firmware does: TLS 1.0 only, a client certificate required, headers that
 * are not quite HTTP, one response per connection, and the token callback.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Server, TLSSocket, connect, createServer } from 'node:tls';

import { ApplianceConnection, Resources } from '../lib/appliance/connection';
import { WASHER } from '../lib/devices/washer';
import { LegacyClient, LegacyHttpError, TokenRejectedError, UntranslatableWriteError } from '../lib/legacy/client';
import { legacyTlsOptions, parseResponse, request } from '../lib/legacy/https';
import { obtainDeviceToken } from '../lib/legacy/token';
import { ClientCredential, mintSelfSignedCredential } from '../lib/protocol/credentials';

const TOKEN = 'token-1234';
const capture = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'legacy', 'washer_tp6x_ww6500_8888.json'), 'utf8'),
) as Record<string, unknown>;

interface Received {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: string;
}

/** A stand-in bridge. `operation` is what /devices/0/operation reports. */
class Bridge {
  readonly received: Received[] = [];
  operation = 'Run';
  remoteControlOff = false;
  garbled = false;
  sawClientCertificate = false;
  negotiated: string | undefined;
  private server!: Server;

  constructor(private readonly credential: ClientCredential) {}

  get port(): number {
    return (this.server.address() as AddressInfo).port;
  }

  async start(): Promise<void> {
    this.server = createServer(
      { ...legacyTlsOptions(this.credential), maxVersion: 'TLSv1', requestCert: true, rejectUnauthorized: false },
      (socket) => this.serve(socket),
    );
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', () => resolve()));
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  private serve(socket: TLSSocket): void {
    this.negotiated = socket.getProtocol() ?? undefined;
    this.sawClientCertificate = Boolean(socket.getPeerCertificate()?.subject);
    let data = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      data = Buffer.concat([data, chunk]);
      const end = data.indexOf('\r\n\r\n');
      if (end < 0) return;
      const lines = data.subarray(0, end).toString('latin1').split('\r\n');
      const headers: Record<string, string> = {};
      for (const line of lines.slice(1)) {
        const colon = line.indexOf(':');
        headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
      }
      const length = Number(headers['content-length'] ?? 0);
      if (data.length < end + 4 + length) return;
      const [method, path] = lines[0].split(' ');
      const body = data.subarray(end + 4, end + 4 + length).toString('utf8');
      this.received.push({ method, path, headers, body });
      void this.answer(socket, method, path, headers);
    });
    socket.on('error', () => undefined);
  }

  private async answer(socket: TLSSocket, method: string, path: string, headers: Record<string, string>): Promise<void> {
    if (method === 'POST' && path === '/devicetoken/request') {
      const [host, port] = headers.host.split(':');
      await this.callBack(host, Number(port));
      return this.reply(socket, 200, {});
    }
    if (headers.authorization !== `Bearer ${TOKEN}`) return this.reply(socket, 401, { errorCode: 'SHE-000' });
    if (this.remoteControlOff) return this.reply(socket, 403, { errorCode: 'SHE-001' });
    if (method === 'PUT') return this.reply(socket, 200, {});
    if (this.garbled) return this.reply(socket, 200, 'Service starting');
    if (path === '/devices/0/operation') return this.reply(socket, 200, { Operation: { state: this.operation } });
    const body = capture[path];
    if (body === undefined) return this.reply(socket, 404, { errorCode: 'SHE-404' });
    // The real thing sends some bodies chunked.
    if (path === '/devices/0/information') return this.reply(socket, 200, body, true);
    return this.reply(socket, 200, body);
  }

  /** The appliance POSTs the token to wherever the request's Host header said. */
  private callBack(host: string, port: number): Promise<void> {
    return new Promise((resolve) => {
      const socket = connect({ host, port, ...legacyTlsOptions(this.credential), rejectUnauthorized: false });
      socket.once('secureConnect', () => {
        const body = JSON.stringify({ DeviceToken: TOKEN });
        socket.write(`POST /devicetoken/response HTTP/1.1\r\nHost: ${host}:${port}\r\nContent-Length: ${body.length}\r\n\r\n${body}`);
      });
      socket.on('data', () => socket.end());
      socket.once('close', () => resolve());
      socket.once('error', () => resolve());
    });
  }

  private reply(socket: TLSSocket, status: number, body: unknown, chunked = false): void {
    const text = Buffer.from(JSON.stringify(body));
    const head = [`HTTP/1.1 ${status} X`, 'Content-Type : application/json', 'X-API-Version : v1.0.0'];
    if (chunked) {
      const half = Math.floor(text.length / 2);
      const chunk = (part: Buffer) => Buffer.concat([Buffer.from(`${part.length.toString(16)}\r\n`), part, Buffer.from('\r\n')]);
      head.push('Transfer-Encoding: chunked');
      socket.end(Buffer.concat([Buffer.from(`${head.join('\r\n')}\r\n\r\n`), chunk(text.subarray(0, half)), chunk(text.subarray(half)), Buffer.from('0\r\n\r\n')]));
    } else {
      head.push(`Content-Length: ${text.length}`);
      socket.end(Buffer.concat([Buffer.from(`${head.join('\r\n')}\r\n\r\n`), text]));
    }
  }
}

let credential: ClientCredential;
let bridge: Bridge;

before(async () => {
  credential = await mintSelfSignedCredential('01234567-89ab-cdef-0123-456789abcdef');
  bridge = new Bridge(credential);
  await bridge.start();
});

after(() => bridge.stop());

function client(token = TOKEN): LegacyClient {
  return new LegacyClient({ host: '127.0.0.1', port: bridge.port, credential, token, timeoutMs: 5000 });
}

test('parses the bridge’s headers, chunked bodies and all', () => {
  const raw = Buffer.from('HTTP/1.1 200 OK\r\nX-API-Version : v1.0.0\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n');
  const response = parseResponse(raw);
  assert.equal(response.status, 200);
  assert.equal(response.headers['x-api-version'], 'v1.0.0');
  assert.equal(response.body.toString(), 'abcde');
  assert.throws(() => parseResponse(Buffer.from('SSH-2.0\r\n\r\n')), /not an HTTP response/);
});

test('a chunk size that is not a plain hex number ends the body', () => {
  const head = 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n';
  for (const size of ['-ffff', '-1', '0x3', 'zz', '', '1ffffffff']) {
    const response = parseResponse(Buffer.from(`${head}3\r\nabc\r\n${size}\r\nde\r\n0\r\n\r\n`));
    assert.equal(response.body.toString(), 'abc', size);
  }
  // A chunk cut short gives what arrived.
  assert.equal(parseResponse(Buffer.from(`${head}ff\r\nabc`)).body.toString(), 'abc');
});

test('a read that answers without JSON fails instead of reporting nothing', async () => {
  bridge.garbled = true;
  try {
    await assert.rejects(client().readAll(), /did not answer with JSON/);
  } finally {
    bridge.garbled = false;
  }
});

test('a body cut short or a bad length is an error, not an answer', () => {
  const head = 'HTTP/1.1 200 OK\r\nContent-Length: ';
  assert.throws(() => parseResponse(Buffer.from(`${head}1000\r\n\r\n{"Device":{"a"`)), /incomplete HTTP response/);
  assert.throws(() => parseResponse(Buffer.from(`${head}abc\r\n\r\n{}`)), /malformed Content-Length/);
  assert.throws(() => parseResponse(Buffer.from(`${head}-1\r\n\r\n{}`)), /malformed Content-Length/);
  assert.equal(parseResponse(Buffer.from(`${head}2\r\n\r\n{}extra`)).body.toString(), '{}');
});

test('speaks TLS 1.0 with the client certificate', async () => {
  const response = await request({ host: '127.0.0.1', port: bridge.port, method: 'GET', path: '/devices/0', credential });
  assert.equal(response.status, 401);
  assert.equal(bridge.negotiated, 'TLSv1');
  assert.ok(bridge.sawClientCertificate);
});

test('reads the appliance as OCF resources, with its identity', async () => {
  const legacy = client();
  const resources = await legacy.readAll();
  const identity = legacy.identity();
  assert.equal(legacy.deviceType, 'Washer');
  assert.deepEqual(identity.types, ['oic.d.washer']);
  assert.match(identity.deviceId, /^legacy:/);
  assert.ok(identity.model);
  const values = WASHER.map(resources, 'en');
  assert.equal(values.remote_control, true);
  assert.equal(values.spin_level, '1400');
});

test('a wrong token and remote control off are told apart', async () => {
  await assert.rejects(client('wrong').readAll(), TokenRejectedError);
  bridge.remoteControlOff = true;
  try {
    await assert.rejects(client().readAll(), (error: unknown) => error instanceof LegacyHttpError && error.remoteControlOff);
  } finally {
    bridge.remoteControlOff = false;
  }
});

test('writes the aggregate, and skips a stop the appliance is already in', async () => {
  const legacy = client();
  await legacy.readAll();
  bridge.received.length = 0;
  bridge.operation = 'Run';
  await legacy.write('/operational/state/vs/0', { machineState: 'pause' });
  await legacy.write('/operational/state/vs/0', { 'x.com.samsung.da.state': 'Ready' });
  const puts = bridge.received.filter((r) => r.method === 'PUT');
  assert.equal(puts.length, 2);
  assert.equal(puts[0].path, '/devices/0');
  assert.match(puts[1].body, /"state":"Ready"/);

  bridge.received.length = 0;
  bridge.operation = 'Ready';
  await legacy.write('/operational/state/vs/0', { 'x.com.samsung.da.state': 'Ready' });
  assert.equal(bridge.received.filter((r) => r.method === 'PUT').length, 0);

  await assert.rejects(legacy.write('/no/such/vs/0', { x: 1 }), UntranslatableWriteError);
});

test('gets a device token through the callback', async () => {
  const token = await obtainDeviceToken({
    host: '127.0.0.1',
    port: bridge.port,
    credential,
    listenAddress: '127.0.0.1',
    callbackPort: 18000 + Math.floor(Math.random() * 2000),
    timeoutMs: 10000,
  });
  assert.equal(token, TOKEN);
  const posted = bridge.received.find((r) => r.path === '/devicetoken/request');
  assert.equal(posted?.headers.devicetoken, 'xxxxxxxxxxx');
});

test('the connection polls the bridge and writes through it', async () => {
  const probe = client();
  await probe.readAll();
  const connection = new ApplianceConnection({
    host: '127.0.0.1',
    port: bridge.port,
    mfl: false,
    credential,
    deviceId: probe.identity().deviceId,
    observeHrefs: [],
    legacy: { token: TOKEN },
  });
  const first = new Promise<Resources>((resolve) => connection.once('update', (resources: Resources) => resolve(resources)));
  connection.start();
  try {
    const resources = await first;
    assert.ok('/operational/state/vs/0' in resources);
    assert.ok(connection.connected);
    bridge.received.length = 0;
    bridge.operation = 'Run';
    await connection.write('/operational/state/vs/0', { 'x.com.samsung.da.state': 'Ready' });
    assert.equal(bridge.received.filter((r) => r.method === 'PUT').length, 1);
  } finally {
    await connection.stop();
  }
});
