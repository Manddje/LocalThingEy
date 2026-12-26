import { WashDial, dialChoices, dialCommand } from '../devices/washer';
import { CycleDevice } from './cycle-device';

/** Washing machines: what a cycle appliance does, and the program's temperature, spin speed and rinses. */
export abstract class WasherDevice extends CycleDevice {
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
