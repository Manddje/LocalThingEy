/**
 * CoAP wire encoding and decoding (RFC 7252, 7641, 7959).
 *
 * Pure functions: no sockets and no DTLS. Ported from the `coap` module of
 * smartthings-local (MIT), which records the appliance behaviour these rules
 * come from.
 */
import { BlockwiseError, MalformedMessageError } from './errors';

export const OPT_ETAG = 4;
export const OPT_OBSERVE = 6;
export const OPT_URI_PATH = 11;
export const OPT_CONTENT_FORMAT = 12;
export const OPT_URI_QUERY = 15;
export const OPT_ACCEPT = 17;
export const OPT_BLOCK2 = 23;
export const OPT_BLOCK1 = 27;
export const OPT_SIZE2 = 28;
export const OPT_SIZE1 = 60;

export const TYPE_CON = 0;
export const TYPE_NON = 1;
export const TYPE_ACK = 2;
export const TYPE_RST = 3;

export const METHOD_GET = 0x01;
export const METHOD_POST = 0x02;
export const METHOD_DELETE = 0x04;

export const CODE_CONTENT = 0x45; // 2.05

/** Content-Format and Accept value for `application/cbor` (60). */
export const CF_CBOR = Buffer.from([0x3c]);

export const OBSERVE_REGISTER = Buffer.alloc(0);
export const OBSERVE_DEREGISTER = Buffer.from([1]);

/** SZX 6 is 1024-byte blocks, the largest CoAP defines. */
export const BLOCK_SZX = 6;
export const MAX_BLOCK2_PAYLOAD_BYTES = 64 * 1024;
export const MAX_BLOCK2_BLOCKS = MAX_BLOCK2_PAYLOAD_BYTES / (1 << (BLOCK_SZX + 4));

export interface CoapOption {
  number: number;
  value: Buffer;
}

export interface CoapMessage {
  type: number;
  code: number;
  mid: number;
  token: Buffer;
  options: CoapOption[];
  payload: Buffer;
}

function extended(value: number): [number, Buffer] {
  if (value < 13) return [value, Buffer.alloc(0)];
  if (value < 269) return [13, Buffer.from([value - 13])];
  const out = Buffer.alloc(2);
  out.writeUInt16BE(value - 269);
  return [14, out];
}

export function encodeOptions(options: readonly CoapOption[]): Buffer {
  const sorted = [...options].sort((a, b) => a.number - b.number);
  const parts: Buffer[] = [];
  let previous = 0;
  for (const option of sorted) {
    const [delta, deltaExt] = extended(option.number - previous);
    const [length, lengthExt] = extended(option.value.length);
    parts.push(Buffer.from([(delta << 4) | length]), deltaExt, lengthExt, option.value);
    previous = option.number;
  }
  return Buffer.concat(parts);
}

export function encodeMessage(message: {
  type: number;
  code: number;
  mid: number;
  token?: Buffer;
  options?: readonly CoapOption[];
  payload?: Buffer;
}): Buffer {
  const token = message.token ?? Buffer.alloc(0);
  if (token.length > 8) throw new RangeError('token must contain at most 8 bytes');
  const header = Buffer.from([
    (1 << 6) | (message.type << 4) | token.length,
    message.code,
    (message.mid >> 8) & 0xff,
    message.mid & 0xff,
  ]);
  const parts = [header, token, encodeOptions(message.options ?? [])];
  if (message.payload && message.payload.length > 0) {
    parts.push(Buffer.from([0xff]), message.payload);
  }
  return Buffer.concat(parts);
}

/**
 * Decode one CoAP datagram. Strict: truncated headers, tokens, extended
 * option fields, option values and empty payload markers are refused.
 */
export function parseMessage(data: Buffer): CoapMessage {
  if (data.length < 4 || data[0] >> 6 !== 1) throw new MalformedMessageError();
  const type = (data[0] >> 4) & 0x03;
  const tokenLength = data[0] & 0x0f;
  if (tokenLength > 8 || data.length < 4 + tokenLength) throw new MalformedMessageError();
  const code = data[1];
  const mid = data.readUInt16BE(2);
  const token = Buffer.from(data.subarray(4, 4 + tokenLength));
  const options: CoapOption[] = [];
  let payload: Buffer = Buffer.alloc(0);
  let i = 4 + tokenLength;
  let previous = 0;

  const readExtended = (nibble: number): number => {
    if (nibble === 13) {
      if (i >= data.length) throw new MalformedMessageError();
      return 13 + data[i++];
    }
    if (nibble === 14) {
      if (i + 2 > data.length) throw new MalformedMessageError();
      const value = 269 + data.readUInt16BE(i);
      i += 2;
      return value;
    }
    if (nibble === 15) throw new MalformedMessageError();
    return nibble;
  };

  while (i < data.length) {
    const byte = data[i];
    if (byte === 0xff) {
      if (i + 1 >= data.length) throw new MalformedMessageError();
      payload = Buffer.from(data.subarray(i + 1));
      break;
    }
    i += 1;
    const delta = readExtended(byte >> 4);
    const length = readExtended(byte & 0x0f);
    const number = previous + delta;
    if (i + length > data.length) throw new MalformedMessageError();
    options.push({ number, value: Buffer.from(data.subarray(i, i + length)) });
    i += length;
    previous = number;
  }
  return { type, code, mid, token, options, payload };
}

/** `0x45` becomes `2.05`. */
export function formatCode(code: number): string {
  return `${code >> 5}.${String(code & 0x1f).padStart(2, '0')}`;
}

export function isSuccess(code: number): boolean {
  return code >> 5 === 2;
}

export function optionValues(options: readonly CoapOption[], number: number): Buffer[] {
  return options.filter((option) => option.number === number).map((option) => option.value);
}

function uintOf(value: Buffer): number {
  let out = 0;
  for (const byte of value) out = out * 256 + byte;
  return out;
}

/** Decode an optional uint option; repeated or over-long values are malformed. */
export function uintOption(
  options: readonly CoapOption[],
  number: number,
  maxLength: number,
): number | undefined {
  const values = optionValues(options, number);
  if (values.length > 1) throw new MalformedMessageError();
  if (values.length === 0) return undefined;
  if (values[0].length > maxLength) throw new MalformedMessageError();
  return uintOf(values[0]);
}

/** Encode a Block1 or Block2 option value. */
export function blockValue(num: number, more: boolean, szx: number): Buffer {
  const value = num * 16 + ((more ? 1 : 0) << 3) + (szx & 7);
  if (value <= 0xff) return Buffer.from([value]);
  if (value <= 0xffff) return Buffer.from([value >> 8, value & 0xff]);
  return Buffer.from([(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]);
}

/** Decode a Block option value; an empty value is block 0, no more, SZX 0. */
export function blockFields(value: Buffer): { num: number; more: boolean; szx: number } {
  const v = uintOf(value);
  return { num: Math.floor(v / 16), more: ((v >> 3) & 1) === 1, szx: v & 0x07 };
}

export interface RequestTarget {
  path: readonly string[];
  query?: readonly string[];
}

/** Uri-Path and Uri-Query options for a request. */
export function targetOptions(target: RequestTarget): CoapOption[] {
  const options: CoapOption[] = target.path.map((segment) => ({
    number: OPT_URI_PATH,
    value: Buffer.from(segment),
  }));
  for (const value of target.query ?? []) {
    options.push({ number: OPT_URI_QUERY, value: Buffer.from(value) });
  }
  return options;
}

/** Build a GET asking for CBOR, with an optional Block2 option. */
export function buildGet(args: {
  type: number;
  mid: number;
  token: Buffer;
  target: RequestTarget;
  blockNumber?: number;
  blockSzx?: number;
  extraOptions?: readonly CoapOption[];
}): Buffer {
  const options = targetOptions(args.target);
  options.push({ number: OPT_ACCEPT, value: CF_CBOR });
  if (args.blockNumber !== undefined) {
    options.push({
      number: OPT_BLOCK2,
      value: blockValue(args.blockNumber, false, args.blockSzx ?? BLOCK_SZX),
    });
  }
  options.push(...(args.extraOptions ?? []));
  return encodeMessage({
    type: args.type,
    code: METHOD_GET,
    mid: args.mid,
    token: args.token,
    options,
  });
}

export function buildEmptyAck(mid: number): Buffer {
  return encodeMessage({ type: TYPE_ACK, code: 0, mid });
}

export type ResponseKind = 'ignore' | 'empty_ack' | 'reset' | 'response';

export interface Classification {
  kind: ResponseKind;
  message: CoapMessage;
  /** The bare ACK to send back when the message was confirmable. */
  acknowledgement?: Buffer;
}

/**
 * Classify an inbound datagram. Empty ACK and RST frames carry no token and
 * are correlated by message ID by the caller; a confirmable message comes
 * with the ACK the transport owes the sender.
 */
export function classify(datagram: Buffer): Classification {
  const message = parseMessage(datagram);
  if ((message.type === TYPE_ACK || message.type === TYPE_RST) && message.code === 0) {
    if (message.token.length || message.options.length || message.payload.length) {
      throw new MalformedMessageError();
    }
    return { kind: message.type === TYPE_ACK ? 'empty_ack' : 'reset', message };
  }
  if (message.type === TYPE_RST) throw new MalformedMessageError();
  const acknowledgement = message.type === TYPE_CON ? buildEmptyAck(message.mid) : undefined;
  if (message.code === 0) return { kind: 'ignore', message, acknowledgement };
  return { kind: 'response', message, acknowledgement };
}

export type BlockStatus = 'duplicate' | 'continue' | 'complete';

/**
 * Bounded, token-stable Block2 reassembly.
 *
 * Block offsets must stay contiguous. A downward SZX change is accepted
 * because appliance firmware may answer at the requested size while
 * advertising a smaller one for the next request; an upward change is not.
 * A missing ETag or Content-Format on a continuation block is tolerated, a
 * conflicting one is not.
 */
export class Block2Accumulator {
  private expected = 0;
  private negotiatedSzx: number | undefined;
  private etagValue: Buffer | undefined;
  private contentFormat: number | undefined;
  private chunks: Buffer[] = [];
  private length = 0;
  private received = 0;
  private responseCode: number | undefined;
  private done = false;

  constructor(
    private readonly token: Buffer,
    private readonly maxBlocks = MAX_BLOCK2_BLOCKS,
    private readonly maxPayloadBytes = MAX_BLOCK2_PAYLOAD_BYTES,
  ) {}

  /** Block number required next, at the currently negotiated SZX. */
  get expectedNumber(): number {
    return this.expected;
  }

  /** SZX for the next request: 1024-byte blocks until the server says less. */
  get szx(): number {
    return this.negotiatedSzx ?? BLOCK_SZX;
  }

  get complete(): boolean {
    return this.done;
  }

  get code(): number {
    return this.responseCode ?? 0;
  }

  get payload(): Buffer {
    return Buffer.concat(this.chunks);
  }

  get blocksReceived(): number {
    return this.received;
  }

  get etag(): Buffer | undefined {
    return this.etagValue;
  }

  add(message: CoapMessage): BlockStatus {
    if (this.done) throw new BlockwiseError();
    if (!message.token.equals(this.token)) throw new BlockwiseError();
    if (message.type === TYPE_RST || message.code === 0) throw new BlockwiseError();

    // A non-success response ends the read. Its body is a diagnostic, not a
    // continuation, so it replaces whatever blocks arrived before it.
    if (!isSuccess(message.code)) {
      if (message.payload.length > this.maxPayloadBytes) throw new BlockwiseError();
      this.responseCode = message.code;
      this.chunks = [message.payload];
      this.length = message.payload.length;
      this.received += 1;
      this.done = true;
      return 'complete';
    }

    const blockValues = optionValues(message.options, OPT_BLOCK2);
    if (blockValues.length > 1) throw new BlockwiseError();
    if (this.expected > 0 && blockValues.length === 0) throw new BlockwiseError();

    let more = false;
    let responseSzx: number | undefined;
    let nextOffset = message.payload.length;
    if (blockValues.length === 1) {
      if (blockValues[0].length > 3) throw new BlockwiseError();
      const fields = blockFields(blockValues[0]);
      more = fields.more;
      responseSzx = fields.szx;
      if (responseSzx > BLOCK_SZX) throw new BlockwiseError();

      const blockSize = 1 << (responseSzx + 4);
      const responseOffset = fields.num * blockSize;
      if (responseOffset < this.length) return 'duplicate';
      if (responseOffset !== this.length) throw new BlockwiseError();
      const requestSzx = this.szx;
      if (this.negotiatedSzx !== undefined && responseSzx > this.negotiatedSzx) {
        throw new BlockwiseError();
      }
      const downshifted = responseSzx < requestSzx;
      const payloadLimit = 1 << ((downshifted ? requestSzx : responseSzx) + 4);
      if (message.payload.length > payloadLimit) throw new BlockwiseError();
      nextOffset = this.length + message.payload.length;
      if (
        more &&
        (message.payload.length === 0 ||
          nextOffset % blockSize !== 0 ||
          (!downshifted && message.payload.length !== blockSize))
      ) {
        throw new BlockwiseError();
      }
    }

    const etags = optionValues(message.options, OPT_ETAG);
    if (etags.length > 1) throw new BlockwiseError();
    const etag = etags[0];
    if (etag !== undefined && (etag.length < 1 || etag.length > 8)) throw new BlockwiseError();
    let contentFormat: number | undefined;
    try {
      contentFormat = uintOption(message.options, OPT_CONTENT_FORMAT, 2);
    } catch {
      throw new BlockwiseError();
    }

    if (this.received > 0) {
      if (message.code !== this.responseCode) throw new BlockwiseError();
      if (etag !== undefined && this.etagValue !== undefined && !etag.equals(this.etagValue)) {
        throw new BlockwiseError();
      }
      if (
        contentFormat !== undefined &&
        this.contentFormat !== undefined &&
        contentFormat !== this.contentFormat
      ) {
        throw new BlockwiseError();
      }
    }
    if (this.length + message.payload.length > this.maxPayloadBytes) throw new BlockwiseError();
    if (this.received >= this.maxBlocks) throw new BlockwiseError();
    if (more && this.received + 1 >= this.maxBlocks) throw new BlockwiseError();

    this.etagValue = etag ?? this.etagValue;
    this.contentFormat = contentFormat ?? this.contentFormat;
    this.negotiatedSzx = responseSzx;
    this.responseCode = message.code;
    this.chunks.push(message.payload);
    this.length += message.payload.length;
    this.received += 1;
    if (more && responseSzx !== undefined) {
      this.expected = nextOffset / (1 << (responseSzx + 4));
      return 'continue';
    }
    this.done = true;
    return 'complete';
  }
}
