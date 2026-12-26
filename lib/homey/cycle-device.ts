import { CycleCommand, courseChoices, courseCommand, cycleActive, stateCommand } from '../devices/cycle';
import type { Resources } from '../devices/common';
import { ApplianceDevice, Values } from './appliance-device';

/** Washers, dryers and dishwashers: start, pause and stop, and cycle triggers. */
export abstract class CycleDevice extends ApplianceDevice {
  private inCycle: boolean | undefined;

  protected override setters(): Record<string, (value: never) => Promise<void>> {
    return { program_select: (code: string) => this.setProgram(code) };
  }

  /**
   * The 8888 bridge answers a program on its own with success and then
   * drops it: it takes one only together with a start. So there is no
   * picker there, and the program cards refuse.
   */
  protected override map(resources: Resources): Values {
    const values = super.map(resources);
    if (this.legacy) delete values.program_select;
    return values;
  }

  /** The picker offers the programs this appliance has, under their names. */
  protected override async onFullRead(resources: Resources): Promise<void> {
    const catalog = this.type.courseCatalog?.(resources);
    const dutch = courseChoices(resources, catalog, 'nl');
    const values = courseChoices(resources, catalog, 'en').map(({ id, name }, index) => ({
      id,
      title: { en: name, nl: dutch[index].name },
    }));
    if (values.length > 0) await this.updateOptions('program_select', { values });
  }

  protected override onValues(values: Values): void {
    if (values.operational_state === undefined) return;
    const active = cycleActive(values);
    const before = this.inCycle;
    this.inCycle = active;
    // The first reading after a start only sets the baseline: a machine
    // found mid-cycle did not just start one.
    if (before === undefined || before === active) return;
    const card = active ? 'cycle_started' : 'cycle_finished';
    const tokens = active ? { program: String(values.program ?? '') } : {};
    this.homey.flow.getDeviceTriggerCard(card).trigger(this, tokens).catch(this.error);
  }

  start(): Promise<void> {
    return this.send('Run', true);
  }

  pause(): Promise<void> {
    return this.send('Pause', true);
  }

  /** Stopping is the safe direction, and is taken with remote control off. */
  stop(): Promise<void> {
    return this.send('Ready', false);
  }

  /** The programs this appliance lists, for the Flow card's autocomplete. */
  programChoices(): { id: string; name: string; description?: string }[] {
    if (this.legacy) return [];
    const resources = this.resources ?? {};
    return courseChoices(resources, this.type.courseCatalog?.(resources), this.homey.i18n.getLanguage()).map(
      // Two programs can share a name; the code tells them apart.
      ({ id, name }) => (name === id ? { id, name } : { id, name, description: id }),
    );
  }

  /** Select a program. The machine has to be on, with remote control on. */
  async setProgram(code: string): Promise<void> {
    if (!this.connected || !this.resources) throw new Error(this.homey.__('errors.not_connected'));
    const command = this.legacy ? undefined : courseCommand(this.resources, code);
    if (!command) throw new Error(this.homey.__('errors.unsupported'));
    await this.command(command.href, command.body, { needsRemoteControl: true });
  }

  private send(command: CycleCommand, needsRemoteControl: boolean): Promise<void> {
    const { href, body } = stateCommand(command);
    return this.command(href, body, { needsRemoteControl });
  }
}
