import {
  Choice,
  Command,
  HREF_BAR_AUDIO,
  HREF_BAR_SWITCH,
  HREF_TV_AUDIO,
  HREF_TV_SWITCH,
  TV_MODE_HREFS,
  TvModeCapability,
  muteCommand,
  normalizeMac,
  playbackCommand,
  powerCommand,
  soundbarCommand,
  soundbarInputs,
  soundbarSoundModes,
  tvChoices,
  tvMacs,
  tvModeCommand,
  volumeCommand,
} from '../devices/av';
import type { Resources } from '../devices/common';
import { wake, wolTargets } from '../appliance/wol';
import { ApplianceDevice } from './appliance-device';

/** Reconnect attempts after a wake, in seconds: the TV is back within a few. */
const AFTER_WAKE_S = [2, 5, 8, 12, 16, 20, 25, 30];

export type ChoiceCapability = 'media_input' | 'sound_mode' | 'picture_mode';

/** What TVs and soundbars share: volume, mute and choices the device names itself. */
abstract class AvDevice extends ApplianceDevice {
  protected abstract readonly switchHref: string;
  protected abstract readonly audioHref: string;

  /** The choices the device offers now for a capability. */
  abstract choices(capability: ChoiceCapability): Choice[];

  protected abstract choiceCommand(capability: ChoiceCapability, id: string): Command | undefined;

  protected override setters(): Record<string, (value: never) => Promise<void>> {
    return {
      onoff: (on: boolean) => this.setPower(on),
      volume_set: (level: number) => this.send(volumeCommand(this.audioHref, level)),
      volume_mute: (mute: boolean) => this.send(muteCommand(this.audioHref, mute)),
      media_input: (id: string) => this.choose('media_input', id),
      sound_mode: (id: string) => this.choose('sound_mode', id),
      picture_mode: (id: string) => this.choose('picture_mode', id),
    };
  }

  protected override async onFullRead(_resources: Resources): Promise<void> {
    for (const capability of ['media_input', 'sound_mode', 'picture_mode'] as const) {
      const choices = this.choices(capability);
      if (choices.length > 0) await this.updateOptions(capability, { values: choices });
    }
  }

  async choose(capability: ChoiceCapability, id: string): Promise<void> {
    const command = this.choiceCommand(capability, id);
    if (!command) throw new Error(this.homey.__('errors.unsupported'));
    await this.send(command);
    // A flow card sets the value too, so the UI shows it before the next read.
    if (this.hasCapability(capability)) await this.setCapabilityValue(capability, id).catch(this.error);
  }

  async setPower(on: boolean): Promise<void> {
    await this.send(powerCommand(this.switchHref, on));
  }

  protected send(command: Command): Promise<void> {
    return this.command(command.href, command.body, { needsRemoteControl: false });
  }

  protected current(): Resources {
    return this.resources ?? {};
  }
}

/**
 * Samsung TVs. A TV that is off has no OCF endpoint at all, so it shows off
 * rather than unreachable once its MAC is known, and turns on by Wake-on-LAN.
 */
export abstract class TvDevice extends AvDevice {
  protected readonly switchHref = HREF_TV_SWITCH;
  protected readonly audioHref = HREF_TV_AUDIO;
  private wakeTimers: NodeJS.Timeout[] = [];

  choices(capability: ChoiceCapability): Choice[] {
    return tvChoices(this.current(), TV_MODE_HREFS[capability as TvModeCapability]);
  }

  protected choiceCommand(capability: ChoiceCapability, id: string): Command | undefined {
    return tvModeCommand(this.current(), capability as TvModeCapability, id);
  }

  protected override async onFullRead(resources: Resources): Promise<void> {
    await super.onFullRead(resources);
    const macs = tvMacs(resources);
    const stored = (this.getStoreValue('macs') as string[] | null) ?? [];
    if (macs.length && JSON.stringify(macs) !== JSON.stringify(stored)) await this.setStoreValue('macs', macs);
  }

  protected override onUnreachable(): boolean {
    if (this.macs().length === 0) return false;
    void this.setCapabilityValue('onoff', false).catch(this.error);
    void this.setAvailable().catch(this.error);
    return true;
  }

  override async onUninit(): Promise<void> {
    this.wakeTimers.forEach((timer) => this.homey.clearTimeout(timer));
    await super.onUninit();
  }

  override async setPower(on: boolean): Promise<void> {
    if (!on) {
      if (this.connected) await super.setPower(false);
      return;
    }
    // Awake in network standby, the TV ignores the magic packet but turns on
    // when its switch is written.
    if (this.connected) return super.setPower(true);
    const macs = this.macs();
    if (macs.length === 0) throw new Error(this.homey.__('errors.no_mac'));
    const sent = await wake(macs, wolTargets(String(this.getSetting('host') ?? '')));
    if (sent === 0) throw new Error(this.homey.__('errors.wake_failed'));
    this.log(`Sent ${sent} Wake-on-LAN packets`);
    this.wakeTimers.forEach((timer) => this.homey.clearTimeout(timer));
    this.wakeTimers = AFTER_WAKE_S.map((seconds) =>
      this.homey.setTimeout(() => this.retryConnection(), seconds * 1000),
    );
  }

  /** The MAC from the settings first, then the ones the TV reported. */
  private macs(): string[] {
    const configured = normalizeMac(this.getSetting('mac'));
    const reported = (this.getStoreValue('macs') as string[] | null) ?? [];
    return [...new Set([...(configured ? [configured] : []), ...reported])];
  }
}

/** Samsung soundbars: power, volume, input, sound mode and playback. */
export abstract class SoundbarDevice extends AvDevice {
  protected readonly switchHref = HREF_BAR_SWITCH;
  protected readonly audioHref = HREF_BAR_AUDIO;

  choices(capability: ChoiceCapability): Choice[] {
    if (capability === 'media_input') return soundbarInputs(this.current());
    if (capability === 'sound_mode') return soundbarSoundModes(this.current());
    return [];
  }

  protected choiceCommand(capability: ChoiceCapability, id: string): Command | undefined {
    return capability === 'picture_mode' ? undefined : soundbarCommand(this.current(), capability, id);
  }

  protected override setters(): Record<string, (value: never) => Promise<void>> {
    return {
      ...super.setters(),
      speaker_playing: (playing: boolean) => this.playback(playing ? 'play' : 'pause'),
      speaker_next: () => this.playback('next'),
      speaker_prev: () => this.playback('previous'),
    };
  }

  async playback(action: 'play' | 'pause' | 'next' | 'previous'): Promise<void> {
    const command = playbackCommand(this.current(), action);
    if (!command) throw new Error(this.homey.__('errors.unsupported'));
    await this.send(command);
  }
}
