import { isIP } from 'node:net';

import Homey from 'homey';

import type { LocalThingsApp } from '../../app';
import { ApplianceConnection, Resources } from '../appliance/connection';
import { OcfResponseError, formatCode } from '../protocol';

export type CapabilityValue = string | number | boolean | null;
export type Values = Record<string, CapabilityValue>;

/** Connection lifecycle and capability updates, shared by every appliance type. */
export abstract class ApplianceDevice extends Homey.Device {
  /** Resources to follow by push. */
  protected abstract readonly observeHrefs: readonly string[];
  /** Capability values for the appliance's current resources. */
  protected abstract map(resources: Resources, language: string): Values;
  /** Whether the appliance reports remote control as switched on. */
  protected abstract remoteControlEnabled(resources: Resources): boolean;

  private connection: ApplianceConnection | undefined;
  private values: Values = {};

  override async onInit(): Promise<void> {
    await this.connect();
  }

  override async onUninit(): Promise<void> {
    await this.disconnect();
  }

  override async onDeleted(): Promise<void> {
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
      this.homey.setTimeout(() => {
        this.disconnect()
          .then(() => this.connect())
          .catch(this.error);
      }, 100);
    }
  }

  /** Called with the new and the previous values after each update. */
  protected onValues(_values: Values, _previous: Values): void {}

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
    if (!connection || !this.getAvailable()) throw new Error(this.homey.__('errors.not_connected'));
    if (
      options.needsRemoteControl &&
      !this.getSetting('ignore_remote_control') &&
      !this.remoteControlEnabled(connection.state)
    ) {
      throw new Error(this.homey.__('errors.remote_control_off'));
    }
    try {
      await connection.write(href, body);
    } catch (error) {
      if (error instanceof OcfResponseError) {
        throw new Error(this.homey.__('errors.refused', { code: formatCode(error.code) }));
      }
      throw error;
    }
  }

  private async connect(): Promise<void> {
    const app = this.homey.app as unknown as LocalThingsApp;
    const host = String(this.getSetting('host') ?? '');
    const addedAt = Number(this.getStoreValue('addedAt')) || 0;
    const connection = new ApplianceConnection({
      host,
      port: Number(this.getStoreValue('port')),
      mfl: Boolean(this.getSetting('mfl')),
      credential: await app.getCredential(),
      deviceId: this.getData().id,
      earlierHosts: app.hostsAddedBefore(addedAt),
      observeHrefs: this.observeHrefs,
      log: (message) => this.log(message),
    });
    connection.on('update', (resources) => this.apply(resources));
    connection.on('available', () => void this.setAvailable().catch(this.error));
    connection.on('unavailable', (reason) => {
      const wrong = reason === 'Another appliance answered at this address';
      void this.setUnavailable(wrong ? this.homey.__('errors.wrong_appliance') : reason).catch(this.error);
    });
    this.connection = connection;
    connection.start();
  }

  private async disconnect(): Promise<void> {
    const connection = this.connection;
    this.connection = undefined;
    connection?.removeAllListeners();
    await connection?.stop();
  }

  private apply(resources: Resources): void {
    const previous = this.values;
    const values = { ...previous, ...this.map(resources, this.homey.i18n.getLanguage()) };
    this.values = values;
    for (const [capability, value] of Object.entries(values)) {
      if (!this.hasCapability(capability) || this.getCapabilityValue(capability) === value) continue;
      this.setCapabilityValue(capability, value).catch(this.error);
    }
    this.onValues(values, previous);
  }
}
