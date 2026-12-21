import {
  OBSERVE_HREFS,
  cycleActive,
  mapWasher,
  remoteControlEnabled,
  stateCommand,
} from '../../lib/devices/washer';
import { Resources } from '../../lib/appliance/connection';
import { ApplianceDevice, Values } from '../../lib/homey/appliance-device';

class WasherDevice extends ApplianceDevice {
  protected readonly observeHrefs = OBSERVE_HREFS;
  private inCycle: boolean | undefined;

  protected map(resources: Resources, language: string): Values {
    return mapWasher(resources, language);
  }

  protected remoteControlEnabled(resources: Resources): boolean {
    return remoteControlEnabled(resources);
  }

  protected override onValues(values: Values): void {
    if (values.operational_state === undefined) return;
    const active = cycleActive(values);
    const before = this.inCycle;
    this.inCycle = active;
    // The first reading after a start only sets the baseline: a machine
    // found mid-cycle did not just start one.
    if (before === undefined || before === active) return;
    const card = active ? 'washer_cycle_started' : 'washer_cycle_finished';
    const tokens = active ? { program: String(values.washer_program ?? '') } : undefined;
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

  private send(state: 'Run' | 'Pause' | 'Ready', needsRemoteControl: boolean): Promise<void> {
    const { href, body } = stateCommand(state);
    return this.command(href, body, { needsRemoteControl });
  }
}

module.exports = WasherDevice;
