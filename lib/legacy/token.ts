/**
 * The device token the 8888 bridge authorizes requests with.
 *
 * The appliance issues it by calling back: we ask on 8888, and the
 * appliance POSTs the token over HTTPS to the address in our request's
 * `Host` header, on port 8889. It does so only while the owner switches on
 * Remote Control (or Smart Control, or Smart Connect) at the appliance. A
 * pending request blocks the next for about a minute, so requests are paced.
 * Ported from LocalThings' legacy_http_token.py (MIT).
 */
import { createSocket } from 'node:dgram';
import { Server, TLSSocket, createServer } from 'node:tls';

import { LEGACY_PORT, legacyTlsOptions, request } from './https';

export const CALLBACK_PORT = 8889;
// Any placeholder is accepted; this is the one the vendor's own clients send.
const PLACEHOLDER_TOKEN = 'xxxxxxxxxxx';
const TOKEN_RE = /"DeviceToken"\s*:\s*"([^"]+)"/;
const MAX_CALLBACK_BYTES = 64 * 1024;
const RETRY_INTERVAL_MS = 15000;

export class CallbackPortUnavailableError extends Error {
  constructor(cause: Error) {
    super(`Port ${CALLBACK_PORT} could not be opened: ${cause.message}`);
    this.name = 'CallbackPortUnavailableError';
  }
}

/** The appliance called back but would not finish the TLS handshake with our certificate. */
export class CallbackCertificateRejectedError extends Error {
  constructor() {
    super('The appliance refused the certificate on the token callback');
    this.name = 'CallbackCertificateRejectedError';
  }
}

/** This machine's address on the appliance's network, from the routing table. */
export function localAddressFor(host: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = createSocket('udp4');
    socket.once('error', (error) => {
      socket.close();
      reject(error);
    });
    // UDP connect sends nothing; it only picks the route.
    socket.connect(9, host, () => {
      const { address } = socket.address();
      socket.close();
      resolve(address);
    });
  });
}

interface Listener {
  token: string | undefined;
  handshakeFailed: boolean;
  close(): Promise<void>;
}

/** The HTTPS listener on 8889. Accepts a callback only from `peer`. */
async function listen(peer: string, credential: { certPem: string; keyPem: string }, port: number): Promise<Listener> {
  const state: Listener = {
    token: undefined,
    handshakeFailed: false,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
  const sockets = new Set<TLSSocket>();
  const server: Server = createServer({ ...legacyTlsOptions(credential) }, (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    const remote = (socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    if (remote !== peer) return socket.destroy();
    socket.setTimeout(10000, () => socket.destroy());
    let data = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      data = Buffer.concat([data, chunk]);
      if (data.length > MAX_CALLBACK_BYTES) return socket.destroy();
      const match = TOKEN_RE.exec(data.toString('utf8'));
      if (!match) return;
      state.token = match[1];
      socket.end('HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    });
    socket.on('error', () => undefined);
  });
  server.on('tlsClientError', (_error, socket) => {
    if ((socket.remoteAddress ?? '').replace(/^::ffff:/, '') === peer) state.handshakeFailed = true;
  });
  const close = state.close;
  state.close = () => {
    sockets.forEach((socket) => socket.destroy());
    return close();
  };
  await new Promise<void>((resolve, reject) => {
    server.once('error', (error) => reject(new CallbackPortUnavailableError(error)));
    server.listen(port, '0.0.0.0', () => resolve());
  });
  return state;
}

export interface TokenOptions {
  host: string;
  credential: { certPem: string; keyPem: string };
  /** How long to wait for the owner to switch on remote control. */
  timeoutMs?: number;
  /** The address the appliance should call back; found from the route by default. */
  listenAddress?: string;
  port?: number;
  callbackPort?: number;
  /** Stop early, for example when the pairing window closes. */
  signal?: AbortSignal;
  log?: (message: string) => void;
}

/**
 * Ask for a token and wait for the callback. Resolves with the token, or
 * undefined if none arrived in time: the appliance has to be awake, remote
 * control switched on during the wait, and port 8889 here reachable from it.
 */
export async function obtainDeviceToken(options: TokenOptions): Promise<string | undefined> {
  const callbackPort = options.callbackPort ?? CALLBACK_PORT;
  const listener = await listen(options.host, options.credential, callbackPort);
  const log = options.log ?? (() => undefined);
  try {
    const address = options.listenAddress ?? (await localAddressFor(options.host));
    const deadline = Date.now() + (options.timeoutMs ?? 90000);
    const done = () => listener.token !== undefined || listener.handshakeFailed || options.signal?.aborted;
    while (!done() && Date.now() < deadline) {
      try {
        const response = await request({
          host: options.host,
          port: options.port ?? LEGACY_PORT,
          method: 'POST',
          path: '/devicetoken/request',
          // The whole trick: the appliance calls back where Host says.
          headers: {
            Host: `${address}:${callbackPort}`,
            'Content-Type': 'application/json',
            DeviceToken: PLACEHOLDER_TOKEN,
          },
          body: Buffer.from('{}'),
          credential: options.credential,
        });
        log(`token request answered ${response.status}`);
        // A TP6X_RAC reports a refused client certificate as nginx's 400.
        if (response.status === 400 && response.body.includes('The SSL certificate error')) {
          throw new CallbackCertificateRejectedError();
        }
      } catch (error) {
        if (error instanceof CallbackCertificateRejectedError) throw error;
        log(`token request failed: ${(error as Error).message}`);
      }
      const waitUntil = Math.min(deadline, Date.now() + RETRY_INTERVAL_MS);
      while (!done() && Date.now() < waitUntil) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (listener.token === undefined && listener.handshakeFailed) throw new CallbackCertificateRejectedError();
    return listener.token;
  } finally {
    await listener.close();
  }
}
