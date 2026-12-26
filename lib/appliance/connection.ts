/**
 * One appliance's connection, kept alive: connect, read everything, follow
 * pushed changes, poll as a fallback, and reconnect when the session drops.
 *
 * Appliances that support push send changes as they happen, but only while
 * their own cloud connection is up, so everything is also re-read every 30
 * seconds. Appliances on the older 8888 bridge have no push and are only
 * polled. Brief disconnects are normal for these appliances: the last
 * values are kept and the appliance is reported unreachable only once a
 * reconnect has failed too.
 */
import { EventEmitter } from 'node:events';

import { LegacyClient } from '../legacy/client';
import { ApplianceCredential, OcfClient, OcfResponseError, isPsk } from '../protocol';
import { connect, readIdentity } from './pairing';

const POLL_INTERVAL_MS = 30000;
const POLL_FAILURES_BEFORE_RECONNECT = 2;
const RECONNECT_DELAYS_MS = [2000, 5000, 15000, 30000, 60000];

export interface ConnectionOptions {
  host: string;
  port: number;
  mfl: boolean;
  credential: ApplianceCredential;
  /** The appliance expected at this address. Another one is refused. */
  deviceId: string;
  /** Hosts of appliances added earlier, for the source-port scheme. */
  earlierHosts?: readonly string[];
  /** Resources to subscribe to, where the appliance has them. */
  observeHrefs: readonly string[];
  /** Read these one by one instead of the `/device/0` collection. */
  readHrefs?: readonly string[];
  /** An appliance on the older HTTPS bridge (TCP 8888), and its device token. */
  legacy?: { token: string };
  log?: (message: string) => void;
}

export type Resources = Record<string, unknown>;

export interface ApplianceConnection {
  /**
   * Resources changed. `resources` is the whole current state; `full` says
   * it comes from a read of every resource rather than one push.
   */
  on(event: 'update', listener: (resources: Resources, full: boolean) => void): this;
  on(event: 'available', listener: () => void): this;
  on(event: 'unavailable', listener: (reason: string, error: Error) => void): this;
}

/**
 * The open link to an appliance: a DTLS session, or the stateless 8888
 * bridge, which only answers polls.
 */
interface Link {
  readonly closed: boolean;
  readAll(): Promise<Resources>;
  write(href: string, body: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

/**
 * AV boards can answer 2.04 to a command they refused, and say so in
 * `controlResponse.result` (HW-Q950T, QN90A).
 */
export class ControlRefusedError extends Error {
  constructor(readonly href: string) {
    super(`${href} refused the command`);
    this.name = 'ControlRefusedError';
  }
}

export class WrongApplianceError extends Error {
  constructor() {
    super('Another appliance answered at this address');
    this.name = 'WrongApplianceError';
  }
}

const ITEM_ID = 'x.com.samsung.da.id';

function itemList(value: unknown): Record<string, unknown>[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const list = value as Record<string, unknown>[];
  return list.every((item) => item && typeof item === 'object' && typeof item[ITEM_ID] === 'string') ? list : undefined;
}

const OPTIONS = 'x.com.samsung.da.options';

function tokenList(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((token) => typeof token === 'string') ? (value as string[]) : undefined;
}

const prefix = (token: string) => token.split('_', 1)[0];

/**
 * `base` with the properties of `change` laid over it. A list of items with
 * ids, such as the compartments in `/temperatures/vs/0`, is merged item by
 * item: a write or a push names only the item it changes, and only the
 * properties it changes. The option tokens of a laundry appliance
 * (`Course_1C`) are replaced by prefix, as the appliance does itself.
 */
export function mergeRep(base: Record<string, unknown>, change: Record<string, unknown>): Record<string, unknown> {
  const merged = { ...base, ...change };
  const had = tokenList(base[OPTIONS]);
  const sent = tokenList(change[OPTIONS]);
  if (had && sent) {
    const replaced = new Set(sent.map(prefix));
    merged[OPTIONS] = [...had.filter((token) => !replaced.has(prefix(token))), ...sent];
  }
  for (const [key, value] of Object.entries(change)) {
    const before = itemList(base[key]);
    const after = itemList(value);
    if (!before || !after) continue;
    const list = before.map((item) => {
      const update = after.find((other) => other[ITEM_ID] === item[ITEM_ID]);
      return update ? { ...item, ...update } : item;
    });
    list.push(...after.filter((item) => !before.some((other) => other[ITEM_ID] === item[ITEM_ID])));
    merged[key] = list;
  }
  return merged;
}

export class ApplianceConnection extends EventEmitter {
  private link: Link | undefined;
  private resources: Resources = {};
  private stopped = true;
  private available = false;
  private failures = 0;
  private attempt = 0;
  private timer: NodeJS.Timeout | undefined;
  private busy: Promise<void> = Promise.resolve();

  constructor(private readonly options: ConnectionOptions) {
    super();
  }

  get state(): Resources {
    return this.resources;
  }

  get connected(): boolean {
    return this.link !== undefined && !this.link.closed;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.attempt = 0;
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    const link = this.link;
    this.link = undefined;
    await this.busy.catch(() => undefined);
    await link?.close().catch(() => undefined);
  }

  /** Write properties to a resource, then show them without waiting for a poll. */
  async write(href: string, body: Record<string, unknown>): Promise<void> {
    const link = this.link;
    if (!link) throw new Error('The appliance is not connected');
    const answer = await this.serial(() => link.write(href, body));
    const control = answer && typeof answer === 'object' ? (answer as { controlResponse?: unknown }).controlResponse : undefined;
    if (control && typeof control === 'object' && (control as { result?: unknown }).result === false) {
      throw new ControlRefusedError(href);
    }
    this.merge(href, body);
    this.emit('update', this.resources, false);
  }

  // -- lifecycle ----------------------------------------------------------

  private schedule(delayMs: number): void {
    clearTimeout(this.timer);
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.tick(), delayMs);
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;
    try {
      // Decided when its turn comes: an attempt that was waiting behind
      // another must not open a second session, nor poll one that is gone.
      await this.serial(() => (this.link ? this.poll() : this.open()));
      this.failures = 0;
      this.attempt = 0;
      this.setAvailable();
      this.schedule(POLL_INTERVAL_MS);
    } catch (error) {
      if (this.stopped) return;
      const reason = (error as Error).message;
      this.log(`${this.link ? 'poll' : 'connect'} failed: ${reason}`);
      if (this.link && ++this.failures < POLL_FAILURES_BEFORE_RECONNECT && !this.link.closed) {
        return this.schedule(POLL_INTERVAL_MS);
      }
      const hadSession = this.link !== undefined;
      await this.drop();
      // A dropped session gets one quiet reconnect before the appliance is
      // called unreachable.
      if (!hadSession || error instanceof WrongApplianceError) this.setUnavailable(reason, error as Error);
      const delay = RECONNECT_DELAYS_MS[Math.min(this.attempt, RECONNECT_DELAYS_MS.length - 1)];
      this.attempt += 1;
      this.schedule(delay);
    }
  }

  private async open(): Promise<void> {
    this.link = this.options.legacy ? await this.openLegacy(this.options.legacy.token) : await this.openOcf();
    this.emit('update', this.resources, true);
  }

  private async openOcf(): Promise<Link> {
    const { options } = this;
    const client = await connect(options);
    let link: Link | undefined;
    try {
      const identity = await readIdentity(client);
      if (identity.deviceId !== options.deviceId) throw new WrongApplianceError();
      link = {
        get closed() {
          return client.session.isClosed;
        },
        readAll: () => this.readOcf(client),
        write: (href, body) => client.write(href, body),
        close: () => client.close(),
      };
      const batch = await link.readAll();
      if (Object.keys(batch).length === 0) throw new Error('The appliance reported no resources');
      if (this.stopped) throw new Error('stopped');

      this.resources = batch;
      // Set before subscribing: the first notifications come with the answers.
      this.link = link;
      client.onChange = (change) => {
        if (this.link !== link || !change.value || typeof change.value !== 'object') return;
        this.merge(change.href, change.value as Record<string, unknown>);
        this.emit('update', this.resources, false);
      };
      client.session.on('close', (error) => {
        if (this.link !== link || this.stopped) return;
        this.log(`session closed: ${error?.message ?? 'by us'}`);
        this.schedule(0); // the next tick notices and reconnects
      });
      for (const href of options.observeHrefs) {
        if (href in batch) await client.observe(href);
      }
      return link;
    } catch (error) {
      if (link && this.link === link) this.link = undefined;
      await client.close().catch(() => undefined);
      throw error;
    }
  }

  /** The 8888 bridge has no session and no push: each poll is a fresh read. */
  private async openLegacy(token: string): Promise<Link> {
    const { options } = this;
    if (isPsk(options.credential)) throw new Error('The 8888 bridge needs the app certificate');
    const client = new LegacyClient({ host: options.host, port: options.port, credential: options.credential, token });
    const batch = await client.readAll();
    if (client.identity().deviceId !== options.deviceId) throw new WrongApplianceError();
    if (Object.keys(batch).length === 0) throw new Error('The appliance reported no resources');
    if (this.stopped) throw new Error('stopped');
    this.resources = batch;
    return {
      closed: false,
      readAll: () => client.readAll(),
      write: (href, body) => client.write(href, body),
      close: async () => undefined,
    };
  }

  private async poll(): Promise<void> {
    const link = this.link;
    if (!link) throw new Error('The appliance is not connected');
    if (link.closed) throw new Error('the session closed');
    const batch = await link.readAll();
    // A short answer never removes a resource: one read cannot tell a lost
    // resource from an incomplete reply.
    for (const [href, rep] of Object.entries(batch)) this.resources = { ...this.resources, [href]: rep };
    this.emit('update', this.resources, true);
  }

  /** The collection, or each listed resource on boards without one. */
  private async readOcf(client: OcfClient): Promise<Resources> {
    const hrefs = this.options.readHrefs;
    if (!hrefs) return client.readBatch('/device/0');
    const resources: Resources = {};
    for (const href of hrefs) {
      try {
        const value = await client.read(href, { timeoutMs: 8000 });
        if (value && typeof value === 'object') resources[href] = value;
      } catch (error) {
        // A resource this model lacks answers 4.04; silence means it is gone.
        if (!(error instanceof OcfResponseError)) throw error;
      }
    }
    return resources;
  }

  /** Try to connect now instead of at the next scheduled attempt. */
  retryNow(): void {
    if (this.stopped || this.link) return;
    this.attempt = 0;
    this.schedule(0);
  }

  private async drop(): Promise<void> {
    const link = this.link;
    this.link = undefined;
    this.failures = 0;
    await link?.close().catch(() => undefined);
  }

  // -- helpers --------------------------------------------------------------

  /** One request sequence at a time: concurrent reads confuse the firmware. */
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.busy.catch(() => undefined).then(task);
    this.busy = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private merge(href: string, rep: Record<string, unknown>): void {
    const previous = this.resources[href];
    const base = previous && typeof previous === 'object' ? (previous as Record<string, unknown>) : {};
    this.resources = { ...this.resources, [href]: mergeRep(base, rep) };
  }

  private setAvailable(): void {
    if (this.available) return;
    this.available = true;
    this.emit('available');
  }

  private setUnavailable(reason: string, error: Error): void {
    this.available = false;
    this.emit('unavailable', reason, error);
  }

  private log(message: string): void {
    this.options.log?.(message);
  }
}
