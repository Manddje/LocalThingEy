import {
  AC_MODES,
  AcMode,
  Write,
  fanCommand,
  fanSpeeds,
  isOn,
  modeCommand,
  powerCommand,
  setpointRange,
  supportedModes,
  temperatureCommand,
} from '../devices/aircon';
import type { Resources } from '../devices/common';
import { ApplianceDevice } from './appliance-device';

const MODE_TITLES: Record<AcMode, { en: string; nl: string }> = {
  auto: { en: 'Auto', nl: 'Automatisch' },
  cool: { en: 'Cool', nl: 'Koelen' },
  dry: { en: 'Dry', nl: 'Drogen' },
  fan: { en: 'Fan', nl: 'Ventileren' },
  heat: { en: 'Heat', nl: 'Verwarmen' },
};

/** Air conditioners: power, mode, setpoint and fan speed. */
export abstract class AirconDevice extends ApplianceDevice {
  protected override setters(): Record<string, (value: never) => Promise<void>> {
    return {
      onoff: (on: boolean) => this.send(powerCommand(on)),
      ac_mode: (mode: AcMode) => this.setMode(mode),
      target_temperature: (value: number) => this.setTemperature(value),
      ac_fan_speed: (id: string) => this.setFanSpeed(id),
    };
  }

  /** The pickers offer what this unit has, under its own names for the fan levels. */
  protected override async onFullRead(resources: Resources): Promise<void> {
    const range = setpointRange(resources);
    if (range && this.hasCapability('target_temperature')) {
      await this.updateOptions('target_temperature', range);
    }
    const modes = supportedModes(resources);
    if (modes.length > 0 && this.hasCapability('ac_mode')) {
      await this.updateOptions('ac_mode', { values: modes.map((id) => ({ id, title: MODE_TITLES[id] })) });
    }
    const speeds = fanSpeeds(resources);
    if (speeds.length > 0 && this.hasCapability('ac_fan_speed')) {
      await this.updateOptions('ac_fan_speed', {
        values: speeds.map(({ id, name }) => ({ id, title: { en: name } })),
      });
    }
  }

  /** The modes this unit has, for a Flow card's autocomplete; all of them while that is unknown. */
  modeChoices(): { id: AcMode; name: string }[] {
    const modes = supportedModes(this.resources ?? {});
    const language = this.homey.i18n.getLanguage() === 'nl' ? 'nl' : 'en';
    return (modes.length > 0 ? modes : AC_MODES).map((id) => ({ id, name: MODE_TITLES[id][language] }));
  }

  /** The fan levels for a Flow card's autocomplete. */
  fanSpeedChoices(): { id: string; name: string }[] {
    return fanSpeeds(this.resources ?? {}).map(({ id, name }) => ({ id, name }));
  }

  async setMode(mode: AcMode): Promise<void> {
    const resources = this.current();
    if (!AC_MODES.includes(mode)) throw new Error(this.homey.__('errors.unsupported'));
    const command = modeCommand(resources, mode);
    if (!command) throw new Error(this.homey.__('errors.unsupported'));
    // A unit refuses a mode while off; it powers on in its last mode.
    if (!isOn(resources)) await this.send(powerCommand(true));
    await this.send(command);
    await this.setCapabilityValue('onoff', true).catch(this.error);
  }

  async setTemperature(value: number): Promise<void> {
    const command = temperatureCommand(this.current(), value);
    if (!command) throw new Error(this.homey.__('errors.unsupported'));
    await this.send(command);
  }

  async setFanSpeed(id: string): Promise<void> {
    const command = fanCommand(this.current(), id);
    if (!command) throw new Error(this.homey.__('errors.unsupported'));
    await this.send(command);
  }

  private current(): Resources {
    const resources = this.resources;
    if (!resources) throw new Error(this.homey.__('errors.not_connected'));
    return resources;
  }

  private send({ href, body }: Write): Promise<void> {
    return this.command(href, body, { needsRemoteControl: false });
  }
}
