/**
 * An appliance on the 8888 bridge, read and written in OCF terms.
 *
 * There is no session: the bridge closes the connection after every
 * response, and has no push, so the appliance is polled. Ported from
 * LocalThings' legacy_http_transport.py (MIT), without the parts for ovens,
 * cooktops, the usage log and settings held for a start (this app never
 * writes a course or wash settings).
 */
import type { Resources } from '../devices/common';
import { HttpResponse, LEGACY_PORT, request } from './https';
import { OCF_TYPES, courseTable, tableFor, toResources, toWrite, unwrap, writeTarget } from './translate';

/** The appliance refused the device token: a new one is needed. */
export class TokenRejectedError extends Error {
  constructor() {
    super('The appliance refused the device token');
    this.name = 'TokenRejectedError';
  }
}

/** The bridge answered a request with an HTTP error. */
export class LegacyHttpError extends Error {
  constructor(
    readonly status: number,
    readonly description?: string,
  ) {
    super(description ? `HTTP ${status}: ${description}` : `HTTP ${status}`);
    this.name = 'LegacyHttpError';
  }

  /** What every request gets while Remote Control is off at the panel. */
  get remoteControlOff(): boolean {
    return this.description === 'SHE-001';
  }
}

/** A write no 8888 resource carries. */
export class UntranslatableWriteError extends Error {
  constructor(href: string) {
    super(`No 8888 resource for ${href}`);
    this.name = 'UntranslatableWriteError';
  }
}

export interface LegacyIdentity {
  deviceId: string;
  types: string[];
  model: string;
  /** The board family (`TP6X_WASHER`), which picks per-family tables. */
  family?: string;
}

type Json = Record<string, unknown>;

function isMap(value: unknown): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const READY = { Device: { Operation: { state: 'Ready' } } };

export class LegacyClient {
  private bodies: Json = {};

  constructor(
    private readonly options: {
      host: string;
      port?: number;
      credential: { certPem: string; keyPem: string };
      token: string;
      timeoutMs?: number;
    },
  ) {}

  /** The record's own `type` (`Washer`), once read. */
  get deviceType(): string | undefined {
    return typeof this.bodies.type === 'string' ? this.bodies.type : undefined;
  }

  /** The device record and the two resources it only links to, as OCF resources. */
  async readAll(): Promise<Resources> {
    const record = unwrap(await this.json('GET', '/devices/0'));
    const bodies: Json = { ...record };
    for (const endpoint of ['configuration', 'information']) {
      try {
        Object.assign(bodies, unwrap(await this.json('GET', `/devices/0/${endpoint}`)));
      } catch (error) {
        // A linked resource that fails is left out rather than failing the read.
        if (error instanceof TokenRejectedError) throw error;
      }
    }
    this.bodies = bodies;
    const information = isMap(bodies.Information) ? bodies.Information : {};
    return {
      ...toResources(bodies, tableFor(this.deviceType)),
      ...courseTable(typeof information.description === 'string' ? information.description : undefined),
    };
  }

  /** Who the appliance is, from the last read. */
  identity(): LegacyIdentity {
    const information = isMap(this.bodies.Information) ? this.bodies.Information : {};
    const serial = typeof information.serialNumber === 'string' ? information.serialNumber : undefined;
    const uuid = typeof this.bodies.uuid === 'string' ? this.bodies.uuid : undefined;
    const modelId = typeof information.modelID === 'string' ? information.modelID.split('|')[0] : '';
    const family = typeof information.description === 'string' ? information.description : undefined;
    const type = this.deviceType ? OCF_TYPES[this.deviceType] : undefined;
    return {
      deviceId: `legacy:${serial ?? uuid ?? this.options.host}`,
      types: type ? [type] : [],
      model: modelId || family || '',
      family,
    };
  }

  /** Write one OCF resource patch, translated. */
  async write(href: string, patch: Json): Promise<void> {
    const table = tableFor(this.deviceType);
    const aggregate = toWrite(href, patch, table);
    if (Object.keys(aggregate.Device).length === 0) throw new UntranslatableWriteError(href);
    // `Ready` on an idle appliance is no no-op: it pauses it and resets the
    // settings dialled in at the panel. So a stop is sent only when a fresh
    // read says it is doing something (measured on a TP6X_WW6500).
    if (JSON.stringify(aggregate) === JSON.stringify(READY) && (await this.operationState()) === 'Ready') return;
    const target = writeTarget(href, aggregate, this.deviceType, table);
    if (!target) throw new UntranslatableWriteError(href);
    await this.json('PUT', target.path, target.body);
  }

  private async operationState(): Promise<string | undefined> {
    try {
      const operation = unwrap(await this.json('GET', '/devices/0/operation')).Operation;
      return isMap(operation) && typeof operation.state === 'string' ? operation.state : undefined;
    } catch {
      return undefined;
    }
  }

  private async json(method: 'GET' | 'PUT', path: string, body?: unknown): Promise<unknown> {
    const response: HttpResponse = await request({
      host: this.options.host,
      port: this.options.port ?? LEGACY_PORT,
      method,
      path,
      headers: {
        Authorization: `Bearer ${this.options.token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : Buffer.from(JSON.stringify(body)),
      credential: this.options.credential,
      timeoutMs: this.options.timeoutMs,
    });
    if (response.status === 401) throw new TokenRejectedError();
    let parsed: unknown;
    try {
      parsed = response.body.length ? JSON.parse(response.body.toString('utf8')) : undefined;
    } catch {
      parsed = response.body.toString('utf8');
    }
    // A read that is not JSON would pass for an appliance with nothing to
    // report, and the last values would stay as if they were current.
    if (response.status < 400 && method === 'GET' && !isMap(parsed) && !Array.isArray(parsed)) {
      throw new Error(`${path} did not answer with JSON`);
    }
    if (response.status >= 400) {
      const description = isMap(parsed)
        ? parsed.errorCode === 'SHE-001'
          ? 'SHE-001'
          : typeof parsed.errorDescription === 'string'
            ? parsed.errorDescription
            : undefined
        : undefined;
      throw new LegacyHttpError(response.status, description);
    }
    return parsed;
  }
}
