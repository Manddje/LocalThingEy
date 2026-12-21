import type { Resources } from '../devices/common';
import {
  PURIFIER_MODES,
  PurifierMode,
  powerCommand,
  purifierModeCommand,
  supportedPurifierModes,
} from '../devices/purifier';
import { ApplianceDevice } from './appliance-device';

const MODE_TITLES: Record<PurifierMode, { en: string; nl: string }> = {
  auto: { en: 'Auto', nl: 'Automatisch' },
  low: { en: 'Low', nl: 'Laag' },
  mid: { en: 'Medium', nl: 'Middel' },
  high: { en: 'High', nl: 'Hoog' },
  max: { en: 'Max', nl: 'Maximaal' },
  windfree: { en: 'WindFree', nl: 'WindFree' },
  sleep: { en: 'Sleep', nl: 'Slapen' },
};

/** Air purifiers: power and fan mode. */
export abstract class PurifierDevice extends ApplianceDevice {
  protected override setters(): Record<string, (value: never) => Promise<void>> {
    return {
      onoff: (on: boolean) => this.setPower(on),
      purifier_mode: (mode: PurifierMode) => this.setMode(mode),
    };
  }

  protected override async onFullRead(resources: Resources): Promise<void> {
    const modes = supportedPurifierModes(resources);
    if (modes.length > 0) {
      await this.updateOptions('purifier_mode', { values: modes.map((id) => ({ id, title: MODE_TITLES[id] })) });
    }
  }

  /** The modes this purifier has, for a Flow card's autocomplete; all of them while that is unknown. */
  modeChoices(): { id: PurifierMode; name: string }[] {
    const modes = supportedPurifierModes(this.resources ?? {});
    const language = this.homey.i18n.getLanguage() === 'nl' ? 'nl' : 'en';
    return (modes.length > 0 ? modes : PURIFIER_MODES).map((id) => ({ id, name: MODE_TITLES[id][language] }));
  }

  async setMode(mode: PurifierMode): Promise<void> {
    const resources = this.current();
    const command = PURIFIER_MODES.includes(mode) ? purifierModeCommand(resources, mode) : undefined;
    if (!command) throw new Error(this.homey.__('errors.unsupported'));
    await this.command(command.href, command.body, { needsRemoteControl: false });
  }

  private async setPower(on: boolean): Promise<void> {
    const { href, body } = powerCommand(this.current(), on);
    await this.command(href, body, { needsRemoteControl: false });
  }

  private current(): Resources {
    const resources = this.resources;
    if (!resources) throw new Error(this.homey.__('errors.not_connected'));
    return resources;
  }
}
