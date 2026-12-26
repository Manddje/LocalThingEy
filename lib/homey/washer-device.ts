import type { Resources } from '../devices/common';
import { DIAL_PICKERS, WASH_DIALS, WashDial, dialChoices, dialCommand } from '../devices/washer';
import type { Values } from './appliance-device';
import { CycleDevice } from './cycle-device';

/** Washing machines: what a cycle appliance does, and the program's temperature, spin speed and rinses. */
export abstract class WasherDevice extends CycleDevice {
  protected override setters(): Record<string, (value: never) => Promise<void>> {
    return {
      ...super.setters(),
      ...Object.fromEntries(WASH_DIALS.map((dial) => [DIAL_PICKERS[dial], (id: string) => this.setDial(dial, id)])),
    };
  }

  /** The 8888 bridge drops a dial that does not come with a start, so it has no pickers. */
  protected override map(resources: Resources): Values {
    const values = super.map(resources);
    if (this.legacy) for (const dial of WASH_DIALS) delete values[DIAL_PICKERS[dial]];
    return values;
  }

  /** The pickers offer what the selected program takes, so they follow each change of program. */
  protected override async onRead(resources: Resources): Promise<void> {
    await super.onRead(resources);
    for (const dial of WASH_DIALS) {
      const dutch = dialChoices(resources, dial, 'nl');
      const values = dialChoices(resources, dial, 'en').map(({ id, name }, index) => ({
        id,
        title: { en: name, nl: dutch[index].name },
      }));
      if (values.length > 0) await this.updateOptions(DIAL_PICKERS[dial], { values });
    }
  }

  /** The values the selected program takes for a dial, for a Flow card's autocomplete. */
  dialChoices(dial: WashDial): { id: string; name: string }[] {
    // The 8888 bridge drops a dial that does not come with a start.
    if (this.legacy) return [];
    return dialChoices(this.resources ?? {}, dial, this.homey.i18n.getLanguage());
  }

  /** Set a dial. The machine has to be on, with remote control on. */
  async setDial(dial: WashDial, id: string): Promise<void> {
    if (!this.connected || !this.resources) throw new Error(this.homey.__('errors.not_connected'));
    const command = this.legacy ? undefined : dialCommand(this.resources, dial, id);
    if (!command) throw new Error(this.homey.__('errors.unsupported'));
    await this.command(command.href, command.body, { needsRemoteControl: true });
  }
}
