/**
 * Air purifiers. Field meanings follow LocalThings' air purifier tables
 * (MIT).
 */
import { ApplianceType, HREF_POWER, Resources, SAMSUNG, Values, bool, mapEnergy, number, rep, text } from './common';

const HREF_POWER_OCF = '/power/0';
const HREF_MODE = '/mode/vs/0';
const HREF_WIND = '/wind/strength/vs/0';
const HREF_SENSORS = '/sensors/vs/0';
const HREF_HEPA = '/filter/hepafilter/vs/0';
/** The 8888 TP6X_VTL and HVTL purifiers: the fan as a level, Auto=0, Sleep=1, Low=2, Mid=3, High=4. */
const HREF_AIRFLOW = '/airflow/vs/0';
const AIRFLOW_LEVELS = ['Auto', 'Sleep', 'Low', 'Mid', 'High'];

/** The values of the `purifier_mode` capability. */
export const PURIFIER_MODES = ['auto', 'low', 'mid', 'high', 'max', 'windfree', 'sleep'] as const;
export type PurifierMode = (typeof PURIFIER_MODES)[number];

/** Device mode names, lowercased, by `purifier_mode`. */
const MODE_NAMES: Record<PurifierMode, string[]> = {
  auto: ['smart', 'auto'],
  low: ['low'],
  mid: ['mid', 'medium'],
  high: ['high'],
  max: ['max', 'turbo'],
  windfree: ['windfree'],
  sleep: ['sleep'],
};

/** Sensor types in `/sensors/vs/0`, by capability. */
const PARTICLES: Record<string, string> = {
  measure_pm10: 'Dust',
  measure_pm25: 'FineDust',
  measure_pm1: 'SuperFineDust',
};

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function first(value: unknown): string | undefined {
  return Array.isArray(value) ? (typeof value[0] === 'string' ? value[0] : undefined) : typeof value === 'string' ? value : undefined;
}

export function modeOfName(name: string | undefined): PurifierMode | undefined {
  if (!name) return undefined;
  const lower = name.toLowerCase();
  return PURIFIER_MODES.find((mode) => MODE_NAMES[mode].includes(lower));
}

interface FanModes {
  href: string;
  /** How a mode is written: in a `modes` list, as a single code, or as a level number. */
  write: 'list' | 'code' | 'level';
  /** Code and name of each mode the unit offers. */
  modes: { code: string; name: string }[];
  current?: string;
}

/**
 * Where the unit keeps its fan mode: newer boards list named modes on
 * `/mode/vs/0`, others numbered codes with names on `/wind/strength/vs/0`.
 */
function fanModes(resources: Resources): FanModes | undefined {
  const mode = rep(resources, HREF_MODE);
  const supported = list(mode?.[`${SAMSUNG}supportedModes`]);
  if (mode && supported.length > 0 && `${SAMSUNG}modes` in mode) {
    return {
      href: HREF_MODE,
      write: 'list',
      modes: supported.map((name) => ({ code: name, name })),
      current: first(mode[`${SAMSUNG}modes`]),
    };
  }
  const wind = rep(resources, HREF_WIND);
  if (wind) {
    const codes = list(wind[`${SAMSUNG}supportedModes`]);
    const names = list(wind[`${SAMSUNG}modesName`]);
    return {
      href: HREF_WIND,
      write: 'code',
      modes: codes.map((code, index) => ({ code, name: names.length === codes.length ? names[index] : code })),
      current: first(wind[`${SAMSUNG}modes`]),
    };
  }
  // Other boards' speedLevel is unreliable, so it is read only on these two.
  const airflow = rep(resources, HREF_AIRFLOW);
  const level = airflow?.[`${SAMSUNG}speedLevel`];
  if (level !== undefined && isVtl(resources)) {
    return {
      href: HREF_AIRFLOW,
      write: 'level',
      modes: AIRFLOW_LEVELS.map((name, index) => ({ code: String(index), name })),
      current: String(level),
    };
  }
  return undefined;
}

function isVtl(resources: Resources): boolean {
  const info = rep(resources, '/information/vs/0');
  return ['modelNum', 'description'].some((name) => {
    const value = info?.[`${SAMSUNG}${name}`];
    return typeof value === 'string' && value.toUpperCase().split(/[^A-Z0-9]+/).some((token) => token === 'VTL' || token === 'HVTL');
  });
}

/** The modes the unit supports, as `purifier_mode` ids. */
export function supportedPurifierModes(resources: Resources): PurifierMode[] {
  const modes = fanModes(resources)?.modes ?? [];
  return PURIFIER_MODES.filter((mode) => modes.some(({ name }) => modeOfName(name) === mode));
}

function sensor(resources: Resources, type: string): number | undefined {
  const items = rep(resources, HREF_SENSORS)?.[`${SAMSUNG}items`];
  if (!Array.isArray(items)) return undefined;
  const item = items.find((entry) => entry && typeof entry === 'object' && entry[`${SAMSUNG}type`] === type);
  const value = item?.[`${SAMSUNG}value`];
  return number(Array.isArray(value) ? value[0] : value);
}

const FILTER_LEVELS: Record<string, string> = { normal: 'ok', wash: 'warning', replace: 'critical' };

export function mapPurifier(resources: Resources): Values {
  const out: Values = {};

  const power = text(resources, HREF_POWER, `${SAMSUNG}power`);
  if (power !== undefined) out.onoff = power === 'On';
  else {
    const ocf = bool(rep(resources, HREF_POWER_OCF)?.value);
    if (ocf !== undefined) out.onoff = ocf;
  }

  const fan = fanModes(resources);
  if (fan) {
    const name = fan.modes.find(({ code }) => code === fan.current)?.name;
    out.purifier_mode = modeOfName(name) ?? null;
  }

  for (const [capability, type] of Object.entries(PARTICLES)) {
    const value = sensor(resources, type);
    if (value !== undefined) out[capability] = value;
  }

  const hepa = rep(resources, HREF_HEPA);
  if (hepa) {
    const usage = number(hepa[`${SAMSUNG}filterUsage`]);
    if (usage !== undefined) out.measure_hepa_filter = Math.max(0, Math.min(100, 100 - usage));
    const status = hepa[`${SAMSUNG}filterStatus`];
    if (typeof status === 'string') out.level_hepa_filter = FILTER_LEVELS[status.toLowerCase()] ?? null;
  }

  mapEnergy(resources, out);
  return out;
}

export type Write = { href: string; body: Record<string, unknown> };

/** The power write, on the vendor resource or, on a board with only that, the OCF one. */
export function powerCommand(resources: Resources, on: boolean): Write {
  if (!rep(resources, HREF_POWER) && rep(resources, HREF_POWER_OCF)) return { href: HREF_POWER_OCF, body: { value: on } };
  return { href: HREF_POWER, body: { [`${SAMSUNG}power`]: on ? 'On' : 'Off' } };
}

/** The write for `mode`, with the unit's own code, or undefined if it has no such mode. */
export function purifierModeCommand(resources: Resources, mode: PurifierMode): Write | undefined {
  const fan = fanModes(resources);
  const entry = fan?.modes.find(({ name }) => modeOfName(name) === mode);
  if (!fan || !entry) return undefined;
  if (fan.write === 'level') return { href: fan.href, body: { [`${SAMSUNG}speedLevel`]: Number(entry.code) } };
  return { href: fan.href, body: { [`${SAMSUNG}modes`]: fan.write === 'list' ? [entry.code] : entry.code } };
}

export const PURIFIER: ApplianceType = {
  deviceType: 'oic.d.airpurifier',
  observeHrefs: [HREF_POWER, HREF_POWER_OCF, HREF_MODE, HREF_WIND, HREF_SENSORS],
  map: mapPurifier,
};
