import { Zone, rapidCommand, setpointCommand, setpointRange } from '../devices/fridge';
import { ApplianceDevice, Values } from './appliance-device';
import type { Resources } from '../devices/common';

const ZONES: Zone[] = ['fridge', 'freezer'];

/** Refrigerators: setpoints per compartment, rapid cooling and freezing. */
export abstract class FridgeDevice extends ApplianceDevice {
  protected override setters(): Record<string, (value: never) => Promise<void>> {
    return {
      'target_temperature.fridge': (value: number) => this.setTarget('fridge', value),
      'target_temperature.freezer': (value: number) => this.setTarget('freezer', value),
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
    await this.setTarget(zone, value);
    await this.setCapabilityValue(`target_temperature.${zone}`, value).catch(this.error);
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
      if (!range || !this.hasCapability(capability)) continue;
      const options = this.getCapabilityOptions(capability) as { min?: number; max?: number; step?: number };
      if (options.min === range.min && options.max === range.max && options.step === range.step) continue;
      await this.setCapabilityOptions(capability, { ...options, ...range });
    }
  }

  private async setTarget(zone: Zone, value: number): Promise<void> {
    const command = this.resources && setpointCommand(this.resources, zone, value);
    if (!command) throw new Error(this.homey.__('errors.not_connected'));
    await this.command(command.href, command.body, { needsRemoteControl: false });
  }

  private async setRapid(zone: Zone, on: boolean): Promise<void> {
    const { href, body } = rapidCommand(zone, on);
    await this.command(href, body, { needsRemoteControl: false });
  }
}
