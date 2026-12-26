import Homey from 'homey';

import { DiscoveredAppliance, discoverAppliances } from './lib/appliance/discovery';
import { cycleActive } from './lib/devices/cycle';
import type { ChoiceCapability, TvDevice } from './lib/homey/av-device';
import type { CycleDevice } from './lib/homey/cycle-device';
import { ClientCredential, fetchSamsungUuid, mintSelfSignedCredential } from './lib/protocol';

const CREDENTIAL_KEY = 'credential';

class OwnThingsApp extends Homey.App {
  private minting: Promise<ClientCredential> | undefined;
  private searching: Promise<DiscoveredAppliance[]> | undefined;

  override async onInit(): Promise<void> {
    this.registerCycleCards();
    this.registerAvCards();
    this.log('OwnThings started');
  }

  /** Flow cards shared by washers, dryers and dishwashers. */
  private registerCycleCards(): void {
    const { flow } = this.homey;
    type Args = { device: CycleDevice };
    flow.getActionCard('cycle_start').registerRunListener(({ device }: Args) => device.start());
    flow.getActionCard('cycle_pause').registerRunListener(({ device }: Args) => device.pause());
    flow.getActionCard('cycle_stop').registerRunListener(({ device }: Args) => device.stop());
    const program = flow.getActionCard('cycle_set_program');
    program.registerArgumentAutocompleteListener('program', async (query: string, { device }: Args) =>
      device.programChoices().filter(({ name }) => name.toLowerCase().includes(query.toLowerCase())),
    );
    program.registerRunListener(({ device, program }: Args & { program: { id: string } }) => device.setProgram(program.id));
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

  /** Flow cards shared by TVs and soundbars; their choices come from the device. */
  private registerAvCards(): void {
    const { flow } = this.homey;
    type Choice = { id: string; name: string };
    type Args = { device: TvDevice };
    const choices = (capability: ChoiceCapability) => async (query: string, { device }: Args) =>
      device
        .choices(capability)
        .filter(({ title }) => title.toLowerCase().includes(query.toLowerCase()))
        .map(({ id, title }) => ({ id, name: title }));

    const input = flow.getActionCard('av_set_input');
    input.registerArgumentAutocompleteListener('input', choices('media_input'));
    input.registerRunListener(({ device, input }: Args & { input: Choice }) => device.choose('media_input', input.id));

    const sound = flow.getActionCard('av_set_sound_mode');
    sound.registerArgumentAutocompleteListener('mode', choices('sound_mode'));
    sound.registerRunListener(({ device, mode }: Args & { mode: Choice }) => device.choose('sound_mode', mode.id));

    const picture = flow.getActionCard('tv_set_picture_mode');
    picture.registerArgumentAutocompleteListener('mode', choices('picture_mode'));
    picture.registerRunListener(({ device, mode }: Args & { mode: Choice }) => device.choose('picture_mode', mode.id));

    const inputIs = flow.getConditionCard('av_input_is');
    inputIs.registerArgumentAutocompleteListener('input', choices('media_input'));
    inputIs.registerRunListener(
      ({ device, input }: Args & { input: Choice }) => device.getCapabilityValue('media_input') === input.id,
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

  /**
   * Where the appliance with this device id answers on the network now, or
   * undefined when a search does not find it. One search serves every
   * device that asks while it runs.
   */
  async locate(deviceId: string): Promise<DiscoveredAppliance | undefined> {
    this.searching ??= discoverAppliances({ log: (message) => this.log(message) }).finally(() => {
      this.searching = undefined;
    });
    const wanted = deviceId.toLowerCase();
    return (await this.searching).find((appliance) => appliance.deviceId.toLowerCase() === wanted);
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

export type { OwnThingsApp };
module.exports = OwnThingsApp;
