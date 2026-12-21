/**
 * Appliances that run a cycle: washers, dryers and dishwashers. They share
 * the operational state, course and lock resources. Field meanings follow
 * LocalThings' operational and laundry tables (MIT).
 */
import { COURSES } from './courses';
import {
  Resources,
  SAMSUNG,
  Values,
  field,
  mapChildLock,
  mapEnergy,
  mapPower,
  mapRemoteControl,
  mapWater,
  minutes,
  number,
  text,
} from './common';

export const HREF_STATE = '/operational/state/vs/0';
export const HREF_COURSE = '/course/vs/0';

const OPERATIONAL_STATES: Record<string, string> = {
  Ready: 'stopped',
  End: 'stopped',
  Stop: 'stopped',
  Run: 'running',
  Running: 'running',
  Pause: 'paused',
  Paused: 'paused',
};

/** The values of the `job_state` capability, across every cycle appliance. */
export const JOB_STATES = [
  'none', 'delaywash', 'weightsensing', 'predrain', 'prewash', 'wash', 'rinse', 'spin', 'drying',
  'airwash', 'airwashing', 'steaming', 'cooling', 'wrinkleprevent', 'finish',
];

/** The current course's code from the option list, e.g. `Course_1C` gives `1C`. */
export function courseCode(resources: Resources): string | undefined {
  const options = field(resources, HREF_COURSE, `${SAMSUNG}options`);
  if (!Array.isArray(options)) return undefined;
  const entry = options.find((option) => typeof option === 'string' && /^Course_[0-9A-Fa-f]+$/.test(option));
  return typeof entry === 'string' ? entry.slice('Course_'.length).toUpperCase() : undefined;
}

/**
 * The course's name in `language` from `catalog`, or its raw code. Codes are
 * not portable between catalogs: the same code names another course on
 * another board generation, so an unknown catalog gives the code.
 */
export function courseName(resources: Resources, catalog: string | undefined, language: string): string | undefined {
  const code = courseCode(resources);
  if (!code) return undefined;
  const names = catalog ? COURSES[catalog]?.[code] : undefined;
  if (!names) return code;
  return (language === 'nl' ? names.nl : undefined) ?? names.en;
}

/** The course table a laundry board reports, e.g. `Table_02`, from the first href that has one. */
export function courseTable(resources: Resources, hrefs: readonly string[]): string | undefined {
  for (const href of hrefs) {
    const table = text(resources, href, `${SAMSUNG}st.courseTable`);
    if (table) return table;
  }
  return undefined;
}

/**
 * State, step, time remaining, progress, program, power, meters and locks:
 * what every cycle appliance reports.
 */
export function mapCycle(resources: Resources, program: string | undefined): Values {
  const out: Values = {};

  const state = text(resources, HREF_STATE, `${SAMSUNG}state`);
  const operational = state ? OPERATIONAL_STATES[state] : undefined;
  if (operational) out.operational_state = operational;

  const progress = text(resources, HREF_STATE, `${SAMSUNG}progress`);
  if (progress !== undefined) {
    const job = progress.toLowerCase();
    out.job_state = JOB_STATES.includes(job) ? job : null;
  }

  const remaining = minutes(field(resources, HREF_STATE, `${SAMSUNG}remainingTime`));
  if (remaining !== undefined) {
    // An idle machine reports the last course's full duration. Nothing is
    // running, so nothing remains.
    out.remaining_time = operational === 'stopped' ? 0 : remaining;
  }

  const percentage = number(field(resources, HREF_STATE, `${SAMSUNG}progressPercentage`));
  if (percentage !== undefined) out.progress = Math.min(100, Math.max(0, percentage));

  if (program !== undefined) out.program = program;

  mapPower(resources, out);
  mapEnergy(resources, out);
  mapWater(resources, out);
  mapChildLock(resources, out);
  mapRemoteControl(resources, out);
  return out;
}

/**
 * A cycle is under way: running or paused, and not sitting at its finished
 * step. A pause is part of the cycle, so it does not count as its end.
 */
export function cycleActive(values: Values): boolean {
  const state = values.operational_state;
  return (state === 'running' || state === 'paused') && values.job_state !== 'finish';
}

export type CycleCommand = 'Run' | 'Pause' | 'Ready';

/** The write that starts, pauses or stops a cycle. */
export function stateCommand(command: CycleCommand): { href: string; body: Record<string, string> } {
  return { href: HREF_STATE, body: { [`${SAMSUNG}state`]: command } };
}
