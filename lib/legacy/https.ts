/**
 * HTTPS to the 8888 bridge, written by hand on `node:tls`.
 *
 * The firmware speaks TLS 1.0 only, which OpenSSL 3 refuses unless the
 * security level is lowered. Its responses are not valid HTTP either (a
 * space before the colon in `X-API-Version : v1.0.0`), which Node's HTTP
 * parser rejects, so the exchange is one request per connection, read to
 * the end and parsed leniently. The appliance's own certificate is not
 * verifiable; on this link the appliance checks ours, and a device token.
 */
import { SecureContextOptions, TLSSocket, connect } from 'node:tls';

export const LEGACY_PORT = 8888;
/** A response bigger than this is not one of the bridge's. */
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

/** TLS options both directions need: TLS 1.0 allowed, our certificate presented. */
export function legacyTlsOptions(credential: { certPem: string; keyPem: string }): SecureContextOptions {
  return {
    cert: credential.certPem,
    key: credential.keyPem,
    minVersion: 'TLSv1',
    ciphers: 'DEFAULT:@SECLEVEL=0',
  };
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

export interface HttpRequest {
  host: string;
  port?: number;
  method: 'GET' | 'PUT' | 'POST';
  path: string;
  headers?: Record<string, string>;
  body?: Buffer;
  credential: { certPem: string; keyPem: string };
  timeoutMs?: number;
}

/** One request on its own connection. Rejects for anything below HTTP. */
export function request(options: HttpRequest): Promise<HttpResponse> {
  const port = options.port ?? LEGACY_PORT;
  return new Promise((resolve, reject) => {
    let settled = false;
    const chunks: Buffer[] = [];
    let size = 0;
    const socket: TLSSocket = connect({
      host: options.host,
      port,
      ...legacyTlsOptions(options.credential),
      rejectUnauthorized: false,
    });
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) return reject(error);
      try {
        resolve(parseResponse(Buffer.concat(chunks)));
      } catch (parseError) {
        reject(parseError as Error);
      }
    };
    const timer = setTimeout(
      () => finish(new Error(`${options.host}:${port} did not answer in time`)),
      options.timeoutMs ?? 15000,
    );
    socket.once('secureConnect', () => {
      const headers: Record<string, string> = {
        Host: `${options.host}:${port}`,
        Accept: '*/*',
        Connection: 'close',
        ...options.headers,
      };
      if (options.body) headers['Content-Length'] = String(options.body.length);
      const head = [`${options.method} ${options.path} HTTP/1.1`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
      socket.write(`${head.join('\r\n')}\r\n\r\n`);
      if (options.body) socket.write(options.body);
    });
    socket.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_RESPONSE_BYTES) return finish(new Error('response too large'));
      chunks.push(chunk);
      // The bridge closes after each response; a complete one can end early.
      if (complete(Buffer.concat(chunks))) finish();
    });
    socket.once('end', () => finish());
    socket.once('error', (error) => finish(error));
  });
}

function splitHead(raw: Buffer): { head: string; body: Buffer } | undefined {
  const end = raw.indexOf('\r\n\r\n');
  if (end < 0) return undefined;
  return { head: raw.subarray(0, end).toString('latin1'), body: raw.subarray(end + 4) };
}

function headerMap(head: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of head.split('\r\n').slice(1)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    // Lenient: `X-API-Version : v1.0.0` has a space before the colon.
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return headers;
}

/** Whether `raw` already holds a whole response with a declared length. */
function complete(raw: Buffer): boolean {
  const parts = splitHead(raw);
  if (!parts) return false;
  const length = headerMap(parts.head)['content-length'];
  return length !== undefined && parts.body.length >= Number(length);
}

export function parseResponse(raw: Buffer): HttpResponse {
  const parts = splitHead(raw);
  if (!parts) throw new Error('incomplete HTTP response');
  const status = /^HTTP\/1\.[01] (\d{3})/.exec(parts.head);
  if (!status) throw new Error('not an HTTP response');
  const headers = headerMap(parts.head);
  let body = parts.body;
  if (headers['content-length'] !== undefined) {
    const length = Number(headers['content-length']);
    if (!Number.isInteger(length) || length < 0) throw new Error('malformed Content-Length');
    // The connection closed early: half a body must not pass for an answer.
    if (body.length < length) throw new Error('incomplete HTTP response');
    body = body.subarray(0, length);
  } else if (/chunked/i.test(headers['transfer-encoding'] ?? '')) body = dechunk(body);
  return { status: Number(status[1]), headers, body };
}

function dechunk(body: Buffer): Buffer {
  const out: Buffer[] = [];
  let offset = 0;
  while (offset < body.length) {
    const lineEnd = body.indexOf('\r\n', offset);
    if (lineEnd < 0) break;
    // Hex digits only: `parseInt` would read `-ffff` as a negative size, and
    // the offset would then never reach the end.
    const digits = body.subarray(offset, lineEnd).toString('latin1').split(';')[0].trim();
    if (!/^[0-9a-f]{1,8}$/i.test(digits)) break;
    const size = parseInt(digits, 16);
    if (size === 0) break;
    out.push(body.subarray(lineEnd + 2, lineEnd + 2 + size));
    offset = lineEnd + 2 + size + 2;
  }
  return Buffer.concat(out);
}
