/**
 * A DTLS session on a UDP socket: the handshake driver, the retransmission
 * timer and the record pump around the I/O-free `DtlsClient`.
 */
import { Socket, createSocket } from 'node:dgram';
import { EventEmitter } from 'node:events';
import { isIPv4, isIPv6 } from 'node:net';

import { DtlsClient, DtlsClientOptions } from './dtls';
import { DtlsError, HandshakeTimeoutError, SessionClosedError } from './errors';

/** What the CoAP session needs from its transport. */
export interface DatagramChannel {
  /** The DTLS fragment length in force, which caps every message. */
  readonly negotiatedFragmentLength: number | undefined;
  /**
   * Derive a key from the session with the TLS 1.2 PRF, for OCF ownership
   * transfer's OwnerPSK. Present only on a real DTLS channel.
   */
  exportKey?(label: string, seed: Buffer, length: number): Buffer;
  send(data: Buffer): void;
  /** Close in an orderly way. Resolves once the socket is released. */
  close(): Promise<void>;
  on(event: 'message', listener: (data: Buffer) => void): this;
  on(event: 'close', listener: (error?: Error) => void): this;
}

export interface DtlsChannelOptions extends DtlsClientOptions {
  host: string;
  port: number;
  /**
   * Fixed UDP source port. The firmware never ages out a peer entry, so a
   * reconnect from a fresh ephemeral port leaves the old one behind;
   * reconnecting from the same port replaces it. See `localSourcePort`.
   */
  localPort?: number;
  handshakeTimeoutMs?: number;
}

export const DTLS_LOCAL_PORT_BASE = 61000;
const HANDSHAKE_TIMEOUT_MS = 12000;

export class DtlsChannel extends EventEmitter implements DatagramChannel {
  private closed = false;

  private constructor(
    private readonly socket: Socket,
    private readonly client: DtlsClient,
  ) {
    super();
  }

  /** Open a socket and complete the DTLS handshake. */
  static async open(options: DtlsChannelOptions): Promise<DtlsChannel> {
    const client = new DtlsClient(options);
    const socket = createSocket(isIPv6(options.host) ? 'udp6' : 'udp4');
    const channel = new DtlsChannel(socket, client);
    try {
      await channel.handshake(options);
    } catch (error) {
      if (!channel.closed) {
        // A handshake we give up ends with an alert, so the appliance does
        // not hold on to its half of it.
        if (error instanceof HandshakeTimeoutError) {
          client.abort(error.message);
          await channel.flushAndWait();
        }
        channel.closed = true;
        await new Promise<void>((resolve) => socket.close(() => resolve()));
      }
      throw error;
    }
    return channel;
  }

  get negotiatedFragmentLength(): number | undefined {
    return this.client.negotiatedFragmentLength;
  }

  exportKey(label: string, seed: Buffer, length: number): Buffer {
    return this.client.exportKey(label, seed, length);
  }

  /** The appliance's certificate chain, leaf first, as DER. */
  get peerChainDer(): Buffer[] {
    return this.client.peerChainDer;
  }

  send(data: Buffer): void {
    if (this.closed) throw new SessionClosedError();
    this.client.send(data);
    this.flush();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.client.shutdown();
    await this.flushAndWait();
    await this.terminate();
  }

  private async handshake(options: DtlsChannelOptions): Promise<void> {
    const { socket, client } = this;
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(options.localPort ?? 0, () => {
        socket.connect(options.port, options.host, () => {
          socket.removeListener('error', reject);
          resolve();
        });
      });
    });

    await new Promise<void>((resolve, reject) => {
      let retransmitTimer: NodeJS.Timeout | undefined;
      const deadline = setTimeout(
        () => settle(new HandshakeTimeoutError()),
        options.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS,
      );
      const settle = (error?: Error) => {
        clearTimeout(deadline);
        clearTimeout(retransmitTimer);
        socket.removeListener('message', onMessage);
        socket.removeListener('error', onError);
        this.removeListener('close', onClose);
        if (error) reject(error);
        else resolve();
      };
      const armRetransmit = () => {
        clearTimeout(retransmitTimer);
        const delay = client.retransmitDelayMs;
        if (delay === undefined) return;
        retransmitTimer = setTimeout(() => {
          if (this.closed) return;
          client.retransmit();
          this.flush();
          armRetransmit();
        }, delay);
      };
      const onError = (error: Error) => settle(error);
      // A send that fails closes the socket: the handshake ends with it.
      const onClose = (error?: Error) => settle(error ?? new SessionClosedError());
      const onMessage = (datagram: Buffer) => {
        if (this.closed) return;
        client.receive(datagram);
        // Flush before reporting a failure: the alert that ends an
        // abandoned handshake is in the outbox.
        this.flush();
        if (client.failed) return settle(new DtlsError(client.failed));
        if (client.established) return settle();
        armRetransmit();
      };
      socket.on('message', onMessage);
      socket.on('error', onError);
      this.once('close', onClose);
      client.start();
      this.flush();
      armRetransmit();
    });

    socket.on('message', (datagram) => this.onDatagram(datagram));
    socket.on('error', (error) => void this.terminate(error));
  }

  private onDatagram(datagram: Buffer): void {
    if (this.closed) return;
    this.client.receive(datagram);
    this.flush();
    for (const data of this.client.takeAppData()) this.emit('message', data);
    if (this.client.failed) void this.terminate(new DtlsError(this.client.failed));
    else if (this.client.peerClosed) void this.terminate();
  }

  private flush(): void {
    if (this.closed) return;
    for (const record of this.client.takeOutbound()) {
      this.socket.send(record, (error) => {
        if (error && !this.closed) void this.terminate(error);
      });
    }
  }

  private flushAndWait(): Promise<void> {
    if (this.closed) return Promise.resolve();
    const records = this.client.takeOutbound();
    return Promise.all(
      records.map((record) => new Promise<void>((resolve) => this.socket.send(record, () => resolve()))),
    ).then(() => undefined);
  }

  private async terminate(error?: Error): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await new Promise<void>((resolve) => this.socket.close(() => resolve()));
    this.emit('close', error);
  }
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function octetPort(host: string): number {
  const offset = isIPv4(host) ? Number(host.split('.')[3]) : crc32(Buffer.from(host)) & 0xff;
  return DTLS_LOCAL_PORT_BASE + offset;
}

/**
 * Deterministic UDP source port for an appliance's DTLS socket: the base
 * plus the last IPv4 octet. `earlier` are the hosts of appliances added
 * before this one; when one of them shares the port, this host moves to a
 * CRC32-derived port above that range, so adding an appliance never moves
 * an existing one.
 */
export function localSourcePort(host: string, earlier: readonly string[] = []): number {
  const port = octetPort(host);
  if (earlier.some((other) => other !== host && octetPort(other) === port)) {
    const base = DTLS_LOCAL_PORT_BASE + 256;
    return base + (crc32(Buffer.from(host)) % (65536 - base));
  }
  return port;
}
