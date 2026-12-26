import { isIP } from 'node:net';

import Homey from 'homey';

import type { OwnThingsApp } from '../../app';
import { ApplianceConnection, ControlRefusedError, Resources, WrongApplianceError } from '../appliance/connection';
import { relocation } from '../appliance/discovery';
import { ApplianceType, Values, capabilityChanges, remoteControlEnabled } from '../devices/common';
import { LegacyHttpError, TokenRejectedError, UntranslatableWriteError } from '../legacy/client';
import { OcfResponseError, PLAINTEXT_PORTS, PskSecret, advertisedPorts, formatCode } from '../protocol';

export type { Values };

/**
 * Bumped when a driver's capability list changes, so existing devices drop
 * what their appliance does not report once more, after their next full read.
 */
const CAPABILITY_SYNC = 2;

/**
 * Minutes to wait after each search for an appliance that stays unreachable.
 * The first search runs as soon as it is unreachable; one that is merely
 * switched off is then looked for every quarter of an hour.
 */
const RELOCATE_WAIT_MIN = [1, 5, 15];

/** Connection lifecycle and capability updates, shared by every appliance type. */
export abstract class ApplianceDevice extends Homey.Device {
  protected abstract readonly type: ApplianceType;

  private connection: ApplianceConnection | undefined;
  private listening = new Set<string>();
  private values: Values = {};
  private syncing: Promise<void> = Promise.resolve();
  private relocating = false;
  private relocations = 0;
  private relocateAfter = 0;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private gone = false;

  override async onInit(): Promise<void> {
    await this.addMissingCapabilities();
    this.listen();
    await this.connect();
  }

  override async onUninit(): Promise<void> {
    this.gone = true;
    await this.disconnect();
  }

  override async onDeleted(): Promise<void> {
    this.gone = true;
    await this.disconnect();
  }

  override async onSettings(event: {
    newSettings: Record<string, unknown>;
    changedKeys: string[];
  }): Promise<string | void> {
    if (event.changedKeys.includes('host') && isIP(String(event.newSettings.host)) === 0) {
      throw new Error(this.homey.__('errors.invalid_host'));
    }
    if (event.changedKeys.some((key) => key === 'host' || key === 'mfl')) {
      // The new values are stored only after this returns.
      this.homey.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = this.homey.setTimeout(() => {
        this.disconnect()
          .then(() => this.connect())
          .catch(this.error);
      }, 100);
    }
  }

  /** The current resources, or undefined while disconnected. */
  protected get resources(): Resources | undefined {
    return this.connection?.state;
  }

  /** What to do when the user sets a capability, by capability id. */
  protected setters(): Record<string, (value: never) => Promise<void>> {
    return {};
  }

  /** Register the setters of the capabilities the device has now. */
  private listen(): void {
    for (const [capability, setter] of Object.entries(this.setters())) {
      if (this.listening.has(capability) || !this.hasCapability(capability)) continue;
      this.registerCapabilityListener(capability, (value: unknown) => setter(value as never));
      this.listening.add(capability);
    }
  }

  /** Called with the new and the previous values after each update. */
  protected onValues(_values: Values, _previous: Values): void {}

  /**
   * The appliance stopped answering. Return true to stay available, as a TV
   * that is switched off does; otherwise it is marked unavailable.
   */
  protected onUnreachable(_reason: string): boolean {
    return false;
  }

  /** Whether a session with the appliance is open now. */
  protected get connected(): boolean {
    return this.connection?.connected ?? false;
  }

  /** Try to connect now rather than at the next scheduled attempt. */
  protected retryConnection(): void {
    this.connection?.retryNow();
  }

  /** Whether the appliance is on the 8888 bridge, which takes fewer writes. */
  protected get legacy(): boolean {
    return this.legacyToken() !== undefined;
  }

  /** The capability values for what the appliance reports. */
  protected map(resources: Resources): Values {
    return this.type.map(resources, this.homey.i18n.getLanguage());
  }

  /** Called after every read or update, before the values are set. */
  protected async onRead(_resources: Resources): Promise<void> {}

  /** Called after each read of every resource, before the values are set. */
  protected async onFullRead(_resources: Resources): Promise<void> {}

  /**
   * Write to the appliance. While remote control is reported off the
   * appliance would ignore the command without saying so, so it is refused
   * here with a reason instead.
   */
  protected async command(
    href: string,
    body: Record<string, unknown>,
    options: { needsRemoteControl: boolean },
  ): Promise<void> {
    const connection = this.connection;
    if (!connection?.connected) throw new Error(this.homey.__('errors.not_connected'));
    if (
      options.needsRemoteControl &&
      !this.getSetting('ignore_remote_control') &&
      !remoteControlEnabled(connection.state)
    ) {
      throw new Error(this.homey.__('errors.remote_control_off'));
    }
    try {
      await connection.write(href, body);
    } catch (error) {
      if (error instanceof OcfResponseError) {
        throw new Error(this.homey.__('errors.refused', { code: formatCode(error.code) }));
      }
      if (error instanceof ControlRefusedError) throw new Error(this.homey.__('errors.control_refused'));
      if (error instanceof UntranslatableWriteError) throw new Error(this.homey.__('errors.unsupported'));
      if (error instanceof TokenRejectedError) throw new Error(this.homey.__('errors.token_rejected'));
      if (error instanceof LegacyHttpError) {
        if (error.remoteControlOff) throw new Error(this.homey.__('errors.remote_control_off'));
        throw new Error(this.homey.__('errors.refused', { code: `HTTP ${error.status}` }));
      }
      throw error;
    }
  }

  /** Change a capability's options where they differ from `wanted`. */
  protected async updateOptions(capability: string, wanted: Record<string, unknown>): Promise<void> {
    if (!this.hasCapability(capability)) return;
    const options = this.getCapabilityOptions(capability) as Record<string, unknown>;
    if (Object.entries(wanted).every(([key, value]) => JSON.stringify(options[key]) === JSON.stringify(value))) return;
    await this.setCapabilityOptions(capability, { ...options, ...wanted });
  }

  /** The capabilities the driver declares. */
  private get declared(): string[] {
    return (this.driver.manifest as { capabilities?: string[] }).capabilities ?? [];
  }

  /**
   * A device paired with an older version of the app gets the capabilities
   * added since. Ones its appliance was found not to report stay away.
   */
  private async addMissingCapabilities(): Promise<void> {
    const absent = new Set((this.getStoreValue('absentCapabilities') as string[] | null) ?? []);
    for (const capability of this.declared) {
      if (!this.hasCapability(capability) && !absent.has(capability)) {
        await this.addCapability(capability).catch(this.error);
      }
    }
    for (const capability of this.getCapabilities()) {
      if (!this.declared.includes(capability)) await this.removeCapability(capability).catch(this.error);
    }
  }

  /**
   * After the first full read, drop the declared capabilities the appliance
   * does not report, so a dryer without a water meter shows none. One it
   * starts reporting later comes back.
   */
  private async syncCapabilities(values: Values, full: boolean): Promise<void> {
    const absent = new Set((this.getStoreValue('absentCapabilities') as string[] | null) ?? []);
    let changed = false;
    const prune = full && this.getStoreValue('capabilitySync') !== CAPABILITY_SYNC;
    const { add, remove } = capabilityChanges(
      this.declared,
      (capability) => this.hasCapability(capability),
      values,
      this.type.buttons,
      prune,
      this.type.pickers,
    );
    for (const capability of add) {
      await this.addCapability(capability);
      changed = absent.delete(capability) || changed;
    }
    for (const capability of remove) {
      await this.removeCapability(capability);
      absent.add(capability);
      changed = true;
    }
    if (prune) await this.setStoreValue('capabilitySync', CAPABILITY_SYNC);
    if (changed) await this.setStoreValue('absentCapabilities', [...absent]);
    this.listen();
  }

  /** This appliance's own pre-shared key, when it was added with one. */
  private credential(): PskSecret | undefined {
    const psk = this.getStoreValue('psk') as PskSecret | null | undefined;
    return psk && typeof psk.pskKey === 'string' ? psk : undefined;
  }

  /** The device token, for an appliance on the 8888 bridge. */
  private legacyToken(): string | undefined {
    if (this.getStoreValue('transport') !== 'legacy') return undefined;
    const token = this.getStoreValue('token');
    return typeof token === 'string' && token ? token : undefined;
  }

  private async connect(): Promise<void> {
    // Removed while a reconnect was on its way: nothing may connect again.
    if (this.gone) return;
    const app = this.homey.app as unknown as OwnThingsApp;
    const token = this.legacyToken();
    const host = String(this.getSetting('host') ?? '');
    const addedAt = Number(this.getStoreValue('addedAt')) || 0;
    const connection = new ApplianceConnection({
      host,
      port: Number(this.getStoreValue('port')),
      mfl: Boolean(this.getSetting('mfl')),
      credential: this.credential() ?? (await app.getCredential()),
      deviceId: this.getData().id,
      earlierHosts: app.hostsAddedBefore(addedAt),
      observeHrefs: this.type.observeHrefs,
      readHrefs: this.type.readHrefs,
      legacy: token ? { token } : undefined,
      log: (message) => this.log(message),
    });
    connection.on('update', (resources, full) => this.apply(resources, full));
    connection.on('available', () => {
      this.relocations = 0;
      this.relocateAfter = 0;
      void this.setAvailable().catch(this.error);
    });
    connection.on('unavailable', (reason, error) => {
      void this.relocate().catch(this.error);
      if (this.onUnreachable(reason)) return;
      let message = reason;
      if (error instanceof WrongApplianceError) message = this.homey.__('errors.wrong_appliance');
      else if (error instanceof TokenRejectedError) message = this.homey.__('errors.token_rejected');
      else if (error instanceof LegacyHttpError && error.remoteControlOff) {
        message = this.homey.__('errors.remote_control_off');
      }
      void this.setUnavailable(message).catch(this.error);
    });
    if (this.gone) return;
    this.connection = connection;
    connection.start();
  }

  /**
   * The appliance does not answer where it was: its address may have changed
   * with a new DHCP lease, or its port with a restart. Search the network
   * for its device id and connect there instead. The connection still
   * refuses another appliance, so a wrong answer only fails to connect.
   */
  private async relocate(): Promise<void> {
    // The 8888 bridge has no CoAP server for the search to find.
    if (this.legacyToken() || this.relocating || Date.now() < this.relocateAfter) return;
    this.relocating = true;
    const wait = RELOCATE_WAIT_MIN[Math.min(this.relocations, RELOCATE_WAIT_MIN.length - 1)];
    this.relocations += 1;
    this.relocateAfter = Date.now() + wait * 60000;
    const connection = this.connection;
    // Settings changed or the device went away meanwhile: then this is moot.
    const stale = () => !connection || this.connection !== connection || connection.connected;
    try {
      const app = this.homey.app as unknown as OwnThingsApp;
      const found = await app.locate(this.getData().id);
      if (!found || stale()) return;
      const current = { host: String(this.getSetting('host') ?? ''), port: Number(this.getStoreValue('port')) };
      const { plaintextPort } = found;
      const advertised = await advertisedPorts(found.host, [
        plaintextPort,
        ...PLAINTEXT_PORTS.filter((port) => port !== plaintextPort),
      ]);
      const moved = relocation(current, found, advertised);
      if (!moved || stale()) return;
      this.log(`Found again at ${moved.host}:${moved.port}; it was at ${current.host}:${current.port}`);
      if (moved.host !== current.host) await this.setSettings({ host: moved.host });
      if (moved.port !== current.port) await this.setStoreValue('port', moved.port);
      await this.disconnect();
      await this.connect();
    } finally {
      this.relocating = false;
    }
  }

  private async disconnect(): Promise<void> {
    this.homey.clearTimeout(this.reconnectTimer);
    const connection = this.connection;
    this.connection = undefined;
    connection?.removeAllListeners();
    await connection?.stop();
  }

  private apply(resources: Resources, full: boolean): void {
    const mapped = this.map(resources);
    // Updates are applied in order, each after the capability list is right.
    this.syncing = this.syncing
      .then(async () => {
        await this.syncCapabilities(mapped, full).catch(this.error);
        if (full) await this.onFullRead(resources).catch(this.error);
        await this.onRead(resources).catch(this.error);
        const previous = this.values;
        const values = { ...previous, ...mapped };
        this.values = values;
        for (const [capability, value] of Object.entries(values)) {
          if (!this.hasCapability(capability) || this.getCapabilityValue(capability) === value) continue;
          await this.setCapabilityValue(capability, value).catch(this.error);
        }
        this.onValues(values, previous);
      })
      .catch(this.error);
  }
}
