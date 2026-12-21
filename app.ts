import Homey from 'homey';

import { ClientCredential, fetchSamsungUuid, mintSelfSignedCredential } from './lib/protocol';

const CREDENTIAL_KEY = 'credential';

class LocalThingsApp extends Homey.App {
  private minting: Promise<ClientCredential> | undefined;

  override async onInit(): Promise<void> {
    this.log('LocalThings started');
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
