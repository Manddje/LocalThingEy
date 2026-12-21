import { isIP } from 'node:net';

import Homey from 'homey';

import type { LocalThingsApp } from '../../app';
import { NoApplianceError, probe } from '../appliance/pairing';
import { ClientCredential } from '../protocol';

/** Pairing by IP address, shared by every appliance type. */
export abstract class ApplianceDriver extends Homey.Driver {
  /** The OCF device type this driver handles, e.g. `oic.d.washer`. */
  protected abstract readonly deviceType: string;

  override async onPair(session: Parameters<Homey.Driver['onPair']>[0]): Promise<void> {
    session.setHandler('probe', async ({ host }: { host: string }) => this.probe(String(host ?? '').trim()));
  }

  private async probe(host: string): Promise<object> {
    const app = this.homey.app as unknown as LocalThingsApp;
    if (isIP(host) === 0) throw new Error(this.homey.__('errors.invalid_host'));

    let credential: ClientCredential;
    try {
      credential = await app.getCredential();
    } catch (error) {
      this.error('Could not create the client certificate', error);
      throw new Error(this.homey.__('errors.cloud_unreachable'));
    }

    const addedAt = Date.now();
    let identity;
    try {
      identity = await probe(host, credential, app.hostsAddedBefore(addedAt), (message) => this.log(message));
    } catch (error) {
      if (error instanceof NoApplianceError) throw new Error(this.homey.__('errors.no_appliance'));
      throw error;
    }
    if (!identity.types.includes(this.deviceType)) {
      const actual = identity.types.filter((type) => type.startsWith('oic.d.')).join(', ') || '?';
      throw new Error(
        this.homey.__('errors.wrong_type', { expected: this.homey.__(this.manifest.name), actual }),
      );
    }
    this.log(`Found ${identity.model} at ${host}:${identity.port}`);
    return {
      name: identity.model ? `Samsung ${identity.model}` : this.homey.__(this.manifest.name),
      data: { id: identity.deviceId },
      store: { port: identity.port, addedAt },
      settings: { host, mfl: identity.mfl },
    };
  }
}
