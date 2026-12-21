import Homey from 'homey';

import { cycleActive } from './lib/devices/cycle';
import type { CycleDevice } from './lib/homey/cycle-device';
import { ClientCredential, fetchSamsungUuid, mintSelfSignedCredential } from './lib/protocol';

const CREDENTIAL_KEY = 'credential';

class LocalThingsApp extends Homey.App {
  private minting: Promise<ClientCredential> | undefined;

  override async onInit(): Promise<void> {
    this.registerCycleCards();
    this.log('LocalThings started');
  }

  /** Flow cards shared by washers, dryers and dishwashers. */
  private registerCycleCards(): void {
    const { flow } = this.homey;
    type Args = { device: CycleDevice };
    flow.getActionCard('cycle_start').registerRunListener(({ device }: Args) => device.start());
    flow.getActionCard('cycle_pause').registerRunListener(({ device }: Args) => device.pause());
    flow.getActionCard('cycle_stop').registerRunListener(({ device }: Args) => device.stop());
    flow
      .getConditionCard('child_lock_is_on')
      .registerRunListener(({ device }: Args) => device.getCapabilityValue('child_lock') === true);
    flow.getConditionCard('cycle_is_running').registerRunListener(({ device }: Args) =>
      cycleActive({
        operational_state: device.getCapabilityValue('operational_state'),
        job_state: device.getCapabilityValue('job_state'),
      }),
    );
  }

  /**
   * The client certificate every appliance is addressed with. Made once:
   * the first call reads a public UUID from Samsung's servers, without an
   * account, and later calls reuse the stored result offline.
   */
  async getCredential(): Promise<ClientCredential> {
    const stored = this.homey.settings.get(CREDENTIAL_KEY) as ClientCredential | null;
    if (stored?.certPem && stored?.keyPem) return stored;
    this.minting ??= (async () => {
      const credential = await mintSelfSignedCredential(await fetchSamsungUuid());
      this.homey.settings.set(CREDENTIAL_KEY, credential);
      this.log('Created the client certificate');
      return credential;
    })().finally(() => {
      this.minting = undefined;
    });
    return this.minting;
  }

  /** Hosts of the appliances added before `addedAt`, across all drivers. */
  hostsAddedBefore(addedAt: number): string[] {
    const hosts: string[] = [];
    for (const driver of Object.values(this.homey.drivers.getDrivers())) {
      for (const device of driver.getDevices()) {
        const other = Number(device.getStoreValue('addedAt')) || 0;
        const host = device.getSetting('host');
        if (typeof host === 'string' && host && other < addedAt) hosts.push(host);
      }
    }
    return hosts;
  }
}

export type { LocalThingsApp };
module.exports = LocalThingsApp;
