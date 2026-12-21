import { CycleCommand, cycleActive, stateCommand } from '../devices/cycle';
import { ApplianceDevice, Values } from './appliance-device';

/** Washers, dryers and dishwashers: start, pause and stop, and cycle triggers. */
export abstract class CycleDevice extends ApplianceDevice {
  private inCycle: boolean | undefined;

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

  private send(command: CycleCommand, needsRemoteControl: boolean): Promise<void> {
    const { href, body } = stateCommand(command);
    return this.command(href, body, { needsRemoteControl });
  }
}
