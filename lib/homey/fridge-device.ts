import { Zone, rapidCommand, setpointCommand, setpointRange, setpointTarget } from '../devices/fridge';
import { ApplianceDevice, Values } from './appliance-device';
import type { Resources } from '../devices/common';

const ZONES: Zone[] = ['fridge', 'freezer'];

/** Refrigerators: setpoints per compartment, rapid cooling and freezing. */
export abstract class FridgeDevice extends ApplianceDevice {
  protected override setters(): Record<string, (value: never) => Promise<void>> {
    return {
      'target_temperature.fridge': async (value: number) => void (await this.setTarget('fridge', value)),
      'target_temperature.freezer': async (value: number) => void (await this.setTarget('freezer', value)),
      power_cool: (on: boolean) => this.setRapid('fridge', on),
      power_freeze: (on: boolean) => this.setRapid('freezer', on),
    };
  }

  /** A compartment door that just opened fires the trigger, once per opening. */
  protected override onValues(values: Values, previous: Values): void {
    for (const zone of ZONES) {
      const capability = `alarm_contact.${zone}`;
      if (values[capability] !== true || previous[capability] !== false) continue;
      this.homey.flow
        .getDeviceTriggerCard('fridge_door_opened')
        .trigger(this, { zone: this.homey.__(`zones.${zone}`) })
        .catch(this.error);
    }
  }

  async setTargetFromFlow(zone: Zone, value: number): Promise<void> {
    // What the appliance was set to, which is `value` in whole degrees.
    const applied = await this.setTarget(zone, value);
    await this.setCapabilityValue(`target_temperature.${zone}`, applied).catch(this.error);
  }

  async setRapidFromFlow(zone: Zone, on: boolean): Promise<void> {
    await this.setRapid(zone, on);
    const capability = zone === 'fridge' ? 'power_cool' : 'power_freeze';
    await this.setCapabilityValue(capability, on).catch(this.error);
  }

  doorOpen(zone: Zone): boolean {
    const capability = `alarm_contact.${zone}`;
    return this.hasCapability(capability) && this.getCapabilityValue(capability) === true;
  }

  /** Each setpoint's range follows what the appliance reports. */
  protected override async onFullRead(resources: Resources): Promise<void> {
    for (const zone of ZONES) {
      const capability = `target_temperature.${zone}`;
      const range = setpointRange(resources, zone);
      if (range) await this.updateOptions(capability, range);
    }
  }

  /** Set a compartment, and return the temperature it was set to. */
  private async setTarget(zone: Zone, value: number): Promise<number> {
    if (!this.connected || !this.resources) throw new Error(this.homey.__('errors.not_connected'));
    const target = setpointTarget(this.resources, zone, value);
    const command = setpointCommand(this.resources, zone, value);
    if (!target || !command) throw new Error(this.homey.__('errors.unsupported'));
    if (!target.allowed) {
      throw new Error(this.homey.__('errors.out_of_range', { min: target.min ?? '', max: target.max ?? '' }));
    }
    await this.command(command.href, command.body, { needsRemoteControl: false });
    return target.celsius;
  }

  private async setRapid(zone: Zone, on: boolean): Promise<void> {
    const { href, body } = rapidCommand(zone, on);
    await this.command(href, body, { needsRemoteControl: false });
  }
}
