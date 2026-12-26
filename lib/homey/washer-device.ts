import { temperatureChoices, temperatureCommand } from '../devices/washer';
import { CycleDevice } from './cycle-device';

/** Washing machines: what a cycle appliance does, and the water temperature. */
export abstract class WasherDevice extends CycleDevice {
  /** The temperatures the selected program takes, for the Flow card's autocomplete. */
  temperatureChoices(): { id: string; name: string }[] {
    return temperatureChoices(this.resources ?? {}, this.homey.i18n.getLanguage());
  }

  /** Set the water temperature. The machine has to be on, with remote control on. */
  async setTemperature(id: string): Promise<void> {
    if (!this.connected || !this.resources) throw new Error(this.homey.__('errors.not_connected'));
    const command = temperatureCommand(this.resources, id);
    if (!command) throw new Error(this.homey.__('errors.unsupported'));
    await this.command(command.href, command.body, { needsRemoteControl: true });
  }
}
