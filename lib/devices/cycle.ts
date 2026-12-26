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
  // The picker, on appliances that list their courses. One on the 8888
  // bridge lists none, and takes no course either.
  const selected = courseCode(resources);
  if (selected !== undefined && courseCodes(resources).length > 0) out.program_select = selected;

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

const HREF_EDIT_COURSE = '/wm/editcourse/vs/0';
const COURSE_CODE = /^[0-9A-F]{2}$/;

function editCourseList(resources: Resources): string[] {
  const list = text(resources, HREF_EDIT_COURSE, `${SAMSUNG}editCourseList`);
  const packed = list?.includes('_') ? list.slice(list.indexOf('_') + 1).toUpperCase() : '';
  return [...new Set((packed.match(/../g) ?? []).filter((code) => COURSE_CODE.test(code)))];
}

/**
 * The records in `supportedOptions`, by course code: a one-digit header,
 * the number of option groups, then one record per course of its code and
 * two bytes per group. A split is taken only when it makes sense: at least
 * two records, each with its own code, the selected course among them.
 * The width the header states is tried first, then the narrowest that
 * splits; one that covers the appliance's own course list wins over one
 * that does not. As in LocalThings (MIT).
 */
function courseRecords(resources: Resources): Map<string, string> {
  const none = new Map<string, string>();
  const raw = field(resources, HREF_COURSE, `${SAMSUNG}supportedOptions`);
  const hex = Array.isArray(raw) ? raw[0] : raw;
  if (typeof hex !== 'string' || hex.length < 3 || hex.length % 2 === 0) return none;
  const body = hex.slice(1).toUpperCase();
  if (!/^[0-9A-F]+$/.test(body)) return none;
  const bytes = body.length / 2;
  const current = courseCode(resources);
  const listed = editCourseList(resources);
  const split = (width: number): Map<string, string> | undefined => {
    if (width < 1 || bytes % width !== 0 || bytes / width < 2) return undefined;
    const records = new Map<string, string>();
    for (let at = 0; at < body.length; at += width * 2) records.set(body.slice(at, at + 2), body.slice(at, at + width * 2));
    if (records.size !== bytes / width) return undefined;
    if (current !== undefined && !records.has(current)) return undefined;
    return records;
  };
  const covers = (records: Map<string, string>) => listed.every((code) => records.has(code));
  const stated = split(1 + 2 * parseInt(hex[0], 16));
  if (stated && covers(stated)) return stated;
  let fallback: Map<string, string> | undefined;
  for (let width = 1; width <= bytes; width += 1) {
    const records = split(width);
    if (!records) continue;
    if (covers(records)) return records;
    fallback ??= records;
  }
  return fallback ?? none;
}

/**
 * The courses that can be selected, by code: the appliance's own list
 * (`EditCourseList_1C1D21`), or on boards that leave it empty the courses
 * in `supportedOptions`.
 */
export function courseCodes(resources: Resources): string[] {
  const listed = editCourseList(resources);
  return listed.length > 0 ? listed : [...courseRecords(resources).keys()];
}

/** Option groups in a course's record: what the course allows for one dial. */
/** The program as a name, and the picker that replaces it where the appliance lists its programs. */
export const PROGRAM_PICKER = { program: 'program_select' } as const;

export const OPTION_WATER_TEMPERATURE = 0x8;
export const OPTION_RINSE = 0x9;
export const OPTION_SPIN = 0xa;

/**
 * The positions in a dial's supported list that the selected course
 * allows, or undefined where the appliance says nothing about it: no
 * readable table, an unknown course, or no group for this dial.
 */
export function courseAllows(resources: Resources, kind: number): number[] | undefined {
  const current = courseCode(resources);
  const record = current === undefined ? undefined : courseRecords(resources).get(current);
  if (!record) return undefined;
  for (let at = 2; at + 4 <= record.length; at += 4) {
    if (parseInt(record[at], 16) !== kind) continue;
    const mask = parseInt(record.slice(at + 2, at + 4), 16);
    return [0, 1, 2, 3, 4, 5, 6, 7].filter((bit) => (mask >> bit) & 1);
  }
  return undefined;
}

/**
 * The selectable courses with their names in `language`, for a picker. The
 * selected course is among them, also where the appliance leaves it out.
 */
export function courseChoices(
  resources: Resources,
  catalog: string | undefined,
  language: string,
): { id: string; name: string }[] {
  const names = catalog ? COURSES[catalog] : undefined;
  const codes = courseCodes(resources);
  const selected = courseCode(resources);
  if (selected !== undefined && codes.length > 0 && !codes.includes(selected)) codes.push(selected);
  return codes.map((id) => {
    const name = names?.[id];
    return { id, name: (language === 'nl' ? name?.nl : undefined) ?? name?.en ?? id };
  });
}

/**
 * The write that selects a course, or undefined for one the appliance does
 * not list. Only the one token is sent: the appliance replaces the token
 * with the same prefix and keeps the rest.
 */
export function courseCommand(
  resources: Resources,
  code: string,
): { href: string; body: Record<string, string[]> } | undefined {
  const wanted = code.toUpperCase();
  if (!courseCodes(resources).includes(wanted)) return undefined;
  return { href: HREF_COURSE, body: { [`${SAMSUNG}options`]: [`Course_${wanted}`] } };
}

export type CycleCommand = 'Run' | 'Pause' | 'Ready';

/** The write that starts, pauses or stops a cycle. */
export function stateCommand(command: CycleCommand): { href: string; body: Record<string, string> } {
  return { href: HREF_STATE, body: { [`${SAMSUNG}state`]: command } };
}
