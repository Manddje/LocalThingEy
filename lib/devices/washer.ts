/**
 * What a washer's resources mean, as Homey capability values. Pure: no
 * Homey and no network, so it is tested against real resource dumps.
 * Field meanings follow LocalThings' washer and laundry tables (MIT).
 */
import { WASHER_COURSES } from './washer-courses';

export type Resources = Record<string, unknown>;
export type CapabilityValue = string | number | boolean | null;

export const DEVICE_TYPE = 'oic.d.washer';

export const HREF_STATE = '/operational/state/vs/0';
const HREF_POWER = '/power/vs/0';
const HREF_COURSE = '/course/vs/0';
const HREF_COURSE_TABLE = '/st/washercourse/vs/0';
const HREF_WASHER = '/washer/vs/0';
const HREF_ENERGY = '/energy/consumption/vs/0';
const HREF_WATER = '/water/consumption/vs/0';
const HREF_KIDS_LOCK = '/kidslock/vs/0';
const HREF_REMOTE_CONTROL = '/remotectrl/vs/0';

/** The resources worth a push subscription: the ones that change mid-cycle. */
export const OBSERVE_HREFS = [HREF_STATE, HREF_POWER, HREF_WASHER, HREF_COURSE, HREF_KIDS_LOCK, HREF_REMOTE_CONTROL];

const OPERATIONAL_STATES: Record<string, string> = {
  Ready: 'stopped',
  End: 'stopped',
  Stop: 'stopped',
  Run: 'running',
  Running: 'running',
  Pause: 'paused',
  Paused: 'paused',
};

/** The values of the `washer_job_state` capability. */
export const JOB_STATES = [
  'none', 'delaywash', 'weightsensing', 'prewash', 'wash', 'rinse', 'spin', 'drying', 'airwash',
  'cooling', 'wrinkleprevent', 'finish',
];

function field(resources: Resources, href: string, name: string): unknown {
  const rep = resources[href];
  return rep && typeof rep === 'object' ? (rep as Record<string, unknown>)[name] : undefined;
}

function text(resources: Resources, href: string, name: string): string | undefined {
  const value = field(resources, href, name);
  return typeof value === 'string' ? value : undefined;
}

function number(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** `01:32:00` in minutes, rounded up. */
export function minutes(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(value);
  if (!match) return undefined;
  return Math.ceil((Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0)) / 60);
}

/** The current cycle's code from the option list, e.g. `Course_1C` gives `1C`. */
export function courseCode(resources: Resources): string | undefined {
  const options = field(resources, HREF_COURSE, 'x.com.samsung.da.options');
  if (!Array.isArray(options)) return undefined;
  const entry = options.find((option) => typeof option === 'string' && /^Course_[0-9A-Fa-f]+$/.test(option));
  return typeof entry === 'string' ? entry.slice('Course_'.length).toUpperCase() : undefined;
}

/** The cycle's name in `language`, or its raw code when the table has none. */
export function courseName(resources: Resources, language: string): string | undefined {
  const code = courseCode(resources);
  if (!code) return undefined;
  const table = text(resources, HREF_COURSE_TABLE, 'x.com.samsung.da.st.courseTable');
  const names = table ? WASHER_COURSES[table]?.[code] : undefined;
  if (!names) return code;
  return (language === 'nl' ? names.nl : undefined) ?? names.en;
}

export function remoteControlEnabled(resources: Resources): boolean {
  return String(field(resources, HREF_REMOTE_CONTROL, 'x.com.samsung.da.remoteControlEnabled')).toLowerCase() === 'true';
}

/**
 * Capability values for what the resources report. A capability is left out
 * when its resource is absent, so a partial read never blanks a value.
 */
export function mapWasher(resources: Resources, language = 'en'): Record<string, CapabilityValue> {
  const out: Record<string, CapabilityValue> = {};

  const state = text(resources, HREF_STATE, 'x.com.samsung.da.state');
  const operational = state ? OPERATIONAL_STATES[state] : undefined;
  if (operational) out.operational_state = operational;

  const progress = text(resources, HREF_STATE, 'x.com.samsung.da.progress');
  if (progress !== undefined) {
    const job = progress.toLowerCase();
    out.washer_job_state = JOB_STATES.includes(job) ? job : null;
  }

  const remaining = minutes(field(resources, HREF_STATE, 'x.com.samsung.da.remainingTime'));
  if (remaining !== undefined) {
    // An idle machine reports the last cycle's full duration. Nothing is
    // running, so nothing remains.
    out.remaining_time = operational === 'stopped' ? 0 : remaining;
  }

  const percentage = number(field(resources, HREF_STATE, 'x.com.samsung.da.progressPercentage'));
  if (percentage !== undefined) out.progress = Math.min(100, Math.max(0, percentage));

  const power = text(resources, HREF_POWER, 'x.com.samsung.da.power');
  if (power !== undefined) out.onoff = power === 'On';

  const program = courseName(resources, language);
  if (program !== undefined) out.washer_program = program;

  const temperature = text(resources, HREF_WASHER, 'x.com.samsung.da.waterTemperature');
  if (temperature !== undefined) out.water_temperature = /^\d+$/.test(temperature) ? `${temperature} °C` : temperature;

  const spin = text(resources, HREF_WASHER, 'x.com.samsung.da.spinLevel');
  if (spin !== undefined) out.spin_level = spin;

  const rinses = number(field(resources, HREF_WASHER, 'x.com.samsung.da.rinseCycles'));
  if (rinses !== undefined) out.rinse_cycles = rinses;

  // Lifetime counters. Zero or less reads as unknown: some boards report 0
  // for a while after a reconnect, which would look like a meter reset.
  const wattHours = number(field(resources, HREF_ENERGY, 'x.com.samsung.da.cumulativePower'));
  if (wattHours !== undefined && wattHours > 0) out.meter_power = Math.round(wattHours) / 1000;

  const millilitres = number(field(resources, HREF_WATER, 'x.com.samsung.da.cumulativeWater'));
  if (millilitres !== undefined && millilitres > 0) out.meter_water = Math.round(millilitres / 1000) / 1000;

  // `Ready` is the unlocked state; every dump reports `Ready` or `Run`.
  const kidsLock = text(resources, HREF_KIDS_LOCK, 'x.com.samsung.da.kidsLock');
  if (kidsLock !== undefined) out.child_lock = kidsLock !== 'Ready';

  if (resources[HREF_REMOTE_CONTROL] !== undefined) out.remote_control = remoteControlEnabled(resources);

  return out;
}

/**
 * A cycle is under way: running or paused, and not sitting at its finished
 * step. A pause is part of the cycle, so it does not count as its end.
 */
export function cycleActive(values: Record<string, CapabilityValue>): boolean {
  const state = values.operational_state;
  return (state === 'running' || state === 'paused') && values.washer_job_state !== 'finish';
}

/** The write that starts, pauses or stops the machine. */
export function stateCommand(command: 'Run' | 'Pause' | 'Ready'): { href: string; body: Record<string, string> } {
  return { href: HREF_STATE, body: { 'x.com.samsung.da.state': command } };
}
