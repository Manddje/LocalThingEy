/**
 * Samsung TVs (`oic.d.tv`) and soundbars (`oic.d.networkaudio`).
 *
 * These Tizen boards have no `/device/0` collection; each resource is read
 * on its own. Hrefs, fields and write shapes follow LocalThings' TV and
 * soundbar tables (MIT), measured on a QN90A, QE85QN95A, HW-S61B, HW-Q700C
 * and HW-Q950T.
 */
import { ApplianceType, Resources, Values, bool, field, number, rep, text } from './common';

// -- TV -------------------------------------------------------------------

const TV = 'x.com.samsung.tv.';
export const HREF_TV_SWITCH = '/sec/tv/switch/binary';
export const HREF_TV_AUDIO = '/sec/tv/audio';
export const HREF_TV_INPUT = '/sec/tv/inputsource';
export const HREF_TV_SOUND = '/sec/tv/mode/sound';
export const HREF_TV_PICTURE = '/sec/tv/mode/picture';
export const HREF_TV_DEVICE_INFO = '/sec/tv/deviceinfo';

/** A choice the device offers: its wire id and the label to show. */
export interface Choice {
  id: string;
  title: string;
}

/**
 * The rows of a TV mode resource (`supportedModes`), labels as the TV
 * gives them in its own language. Two inputs both called "PC" are told
 * apart by their id.
 */
export function tvChoices(resources: Resources, href: string): Choice[] {
  const rows = field(resources, href, `${TV}supportedModes`);
  if (!Array.isArray(rows)) return [];
  const options: Choice[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = (row as Record<string, unknown>)[`${TV}id`];
    const name = (row as Record<string, unknown>)[`${TV}name`];
    if (typeof id === 'string' && id && typeof name === 'string' && name && !options.some((o) => o.id === id)) {
      options.push({ id, title: name });
    }
  }
  const count = (title: string) => options.filter((option) => option.title === title).length;
  const labelled = options.map((option) => ({
    id: option.id,
    title: count(option.title) > 1 ? `${option.title} (${option.id})` : option.title,
  }));
  // A label that still repeats falls back to the ids.
  return new Set(labelled.map((option) => option.title)).size === labelled.length
    ? labelled
    : options.map((option) => ({ id: option.id, title: option.id }));
}

/** Writes are accepted only where the resource lists the actuator interface. */
function writable(resources: Resources, href: string): boolean {
  const ifs = field(resources, href, 'if');
  return Array.isArray(ifs) && ifs.includes('oic.if.a');
}

function volume(resources: Resources, href: string): number | undefined {
  const value = number(field(resources, href, 'volume'));
  return value === undefined ? undefined : Math.max(0, Math.min(1, value / 100));
}

export function mapTv(resources: Resources): Values {
  const values: Values = {};
  const on = bool(field(resources, HREF_TV_SWITCH, 'value'));
  if (on !== undefined) values.onoff = on;
  const level = volume(resources, HREF_TV_AUDIO);
  if (level !== undefined) values.volume_set = level;
  const mute = bool(field(resources, HREF_TV_AUDIO, 'mute'));
  if (mute !== undefined) values.volume_mute = mute;
  for (const [capability, href] of [
    ['media_input', HREF_TV_INPUT],
    ['sound_mode', HREF_TV_SOUND],
    ['picture_mode', HREF_TV_PICTURE],
  ] as const) {
    const current = text(resources, href, `${TV}currentMode`);
    const choices = tvChoices(resources, href);
    // Only a choice the TV lists can be shown; a mode list can go empty for a while.
    if (current && choices.some((choice) => choice.id === current) && writable(resources, href)) {
      values[capability] = current;
    }
  }
  return values;
}

/** The capability's href on a TV. */
export const TV_MODE_HREFS = {
  media_input: HREF_TV_INPUT,
  sound_mode: HREF_TV_SOUND,
  picture_mode: HREF_TV_PICTURE,
} as const;
export type TvModeCapability = keyof typeof TV_MODE_HREFS;

export function tvModeCommand(
  resources: Resources,
  capability: TvModeCapability,
  id: string,
): Command | undefined {
  const href = TV_MODE_HREFS[capability];
  if (!writable(resources, href) || !tvChoices(resources, href).some((choice) => choice.id === id)) return undefined;
  return { href, body: { [`${TV}currentMode`]: id } };
}

/** The MAC addresses to wake, wired first. A wired set can sit under its Wi-Fi MAC. */
export function tvMacs(resources: Resources): string[] {
  const macs: string[] = [];
  for (const name of [`${TV}ethmac`, `${TV}wifimac`]) {
    const mac = normalizeMac(field(resources, HREF_TV_DEVICE_INFO, name));
    if (mac && !macs.includes(mac)) macs.push(mac);
  }
  return macs;
}

export const SAMSUNG_TV: ApplianceType = {
  deviceType: 'oic.d.tv',
  // Not observed: subscriptions have not been shown to leave the
  // SmartThings app's own session alone.
  observeHrefs: [],
  readHrefs: [HREF_TV_SWITCH, HREF_TV_AUDIO, HREF_TV_INPUT, HREF_TV_SOUND, HREF_TV_PICTURE, HREF_TV_DEVICE_INFO],
  map: (resources) => mapTv(resources),
};

// -- soundbar -------------------------------------------------------------

const NA = 'x.com.samsung.networkaudio.';
export const HREF_BAR_SWITCH = '/sec/networkaudio/switch/binary';
export const HREF_BAR_AUDIO = '/sec/networkaudio/audio';
export const HREF_BAR_MODE = '/sec/networkaudio/mode';
export const HREF_BAR_SOUNDMODE = '/sec/networkaudio/soundmode';
export const HREF_BAR_PLAYBACK_STATUS = '/sec/networkaudio/playback';
export const HREF_BAR_DEVICE_INFO = '/sec/networkaudio/deviceinfo';

/** The two layouts SmartThings' media resources come in; a bar serves one. */
const MEDIA_LAYOUTS = [
  { playback: '/capability/mediaPlayback/main/0', trackControl: '/capability/mediaTrackControl/main/0' },
  { playback: '/sec/networkaudio/av/mediaPlayback', trackControl: '/sec/networkaudio/av/mediaTrackControl' },
];

/** Inputs that never carry a network stream; the play state is stale on them. */
const WIRED_INPUTS = ['hdmi', 'optical', 'd.in', 'aux', 'arc'];

const INPUT_TITLES: Record<string, string> = {
  optical: 'Optical',
  bt: 'Bluetooth',
  wifiidle: 'Wi-Fi',
  wifi: 'Wi-Fi',
  arc: 'HDMI ARC',
  'hdmi-arc': 'HDMI ARC',
  'd.in': 'Digital in',
  aux: 'AUX',
  usb: 'USB',
};

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : [];
}

function inputTitle(id: string): string {
  const known = INPUT_TITLES[id.toLowerCase()];
  if (known) return known;
  const hdmi = /^hdmi(\d*)$/i.exec(id);
  if (hdmi) return hdmi[1] ? `HDMI ${hdmi[1]}` : 'HDMI';
  return id;
}

function modeTitle(id: string): string {
  return id.replace(/(^|\s)([a-z])/g, (_match, space: string, letter: string) => space + letter.toUpperCase());
}

export function soundbarInputs(resources: Resources): Choice[] {
  return strings(field(resources, HREF_BAR_MODE, 'supportedModes')).map((id) => ({ id, title: inputTitle(id) }));
}

export function soundbarSoundModes(resources: Resources): Choice[] {
  return strings(field(resources, HREF_BAR_SOUNDMODE, `${NA}supportedSoundmode`)).map((id) => ({
    id,
    title: modeTitle(id),
  }));
}

function mediaLayout(resources: Resources) {
  return MEDIA_LAYOUTS.find((layout) => rep(resources, layout.playback));
}

function streamActive(resources: Resources): boolean {
  const source = text(resources, HREF_BAR_MODE, 'mode');
  return !(source && WIRED_INPUTS.some((prefix) => source.toLowerCase().startsWith(prefix)));
}

export function mapSoundbar(resources: Resources): Values {
  const values: Values = {};
  const on = bool(field(resources, HREF_BAR_SWITCH, 'value'));
  if (on !== undefined) values.onoff = on;
  const level = volume(resources, HREF_BAR_AUDIO);
  if (level !== undefined) values.volume_set = level;
  const mute = bool(field(resources, HREF_BAR_AUDIO, 'mute'));
  if (mute !== undefined) values.volume_mute = mute;
  const input = text(resources, HREF_BAR_MODE, 'mode');
  if (input && soundbarInputs(resources).some((choice) => choice.id === input)) values.media_input = input;
  const mode = text(resources, HREF_BAR_SOUNDMODE, `${NA}soundmode`);
  if (mode && soundbarSoundModes(resources).some((choice) => choice.id === mode)) values.sound_mode = mode;

  const layout = mediaLayout(resources);
  if (layout) {
    const status = text(resources, HREF_BAR_PLAYBACK_STATUS, `${NA}status`);
    const modes = strings(field(resources, layout.playback, 'modes'));
    const playing = status !== undefined ? status.toUpperCase() === 'PLAYING' : modes[0] === 'play';
    values.speaker_playing = playing && streamActive(resources);
  }
  return values;
}

export function soundbarCommand(
  resources: Resources,
  capability: 'media_input' | 'sound_mode',
  id: string,
): Command | undefined {
  if (capability === 'media_input') {
    return soundbarInputs(resources).some((choice) => choice.id === id)
      ? { href: HREF_BAR_MODE, body: { mode: id } }
      : undefined;
  }
  return soundbarSoundModes(resources).some((choice) => choice.id === id)
    ? { href: HREF_BAR_SOUNDMODE, body: { [`${NA}soundmode`]: id } }
    : undefined;
}

/** Play, pause, next or previous on whichever media layout the bar serves. */
export function playbackCommand(
  resources: Resources,
  action: 'play' | 'pause' | 'next' | 'previous',
): Command | undefined {
  const layout = mediaLayout(resources);
  if (!layout) return undefined;
  if (action === 'next' || action === 'previous') return { href: layout.trackControl, body: { modes: [action] } };
  return { href: layout.playback, body: { modes: [action === 'play' ? 'play' : 'pause'] } };
}

export const SOUNDBAR: ApplianceType = {
  deviceType: 'oic.d.networkaudio',
  // No push: a subscription drops the SmartThings app's session until the
  // bar is power-cycled.
  observeHrefs: [],
  readHrefs: [
    HREF_BAR_SWITCH,
    HREF_BAR_AUDIO,
    HREF_BAR_MODE,
    HREF_BAR_SOUNDMODE,
    HREF_BAR_PLAYBACK_STATUS,
    ...MEDIA_LAYOUTS.map((layout) => layout.playback),
  ],
  map: (resources) => mapSoundbar(resources),
  buttons: { speaker_next: 'speaker_playing', speaker_prev: 'speaker_playing' },
};

// -- both -----------------------------------------------------------------

export interface Command {
  href: string;
  body: Record<string, unknown>;
}

export function powerCommand(href: string, on: boolean): Command {
  return { href, body: { value: on } };
}

export function volumeCommand(href: string, level: number): Command {
  return { href, body: { volume: Math.round(Math.max(0, Math.min(1, level)) * 100) } };
}

export function muteCommand(href: string, mute: boolean): Command {
  return { href, body: { mute } };
}

/** `aa:bb:cc:dd:ee:ff`, or undefined for anything that is not a MAC (or is all zeros). */
export function normalizeMac(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const digits = value.trim().toLowerCase().replace(/[:\-.]/g, '');
  if (!/^[0-9a-f]{12}$/.test(digits) || /^0+$/.test(digits)) return undefined;
  return digits.match(/../g)?.join(':');
}
