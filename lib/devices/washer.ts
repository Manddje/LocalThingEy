/**
 * Washing machines, washer-dryers included. Field meanings follow
 * LocalThings' washer and laundry tables (MIT).
 */
import { ApplianceType, HREF_KIDS_LOCK, HREF_POWER, HREF_REMOTE_CONTROL, Resources, SAMSUNG, Values, field, number, text } from './common';
import { HREF_COURSE, HREF_STATE, OPTION_RINSE, OPTION_SPIN, OPTION_WATER_TEMPERATURE, courseAllows, courseCode, courseName, courseTable, mapCycle, PROGRAM_PICKER } from './cycle';

const HREF_WASHER = '/washer/vs/0';
const TABLE_HREFS = ['/st/washercourse/vs/0'];

function catalog(resources: Resources): string | undefined {
  const table = courseTable(resources, TABLE_HREFS);
  return table && `washer_cycle_${table.toLowerCase()}`;
}

export function mapWasher(resources: Resources, language = 'en'): Values {
  const out = mapCycle(resources, courseName(resources, catalog(resources), language));

  const temperature = text(resources, HREF_WASHER, `${SAMSUNG}waterTemperature`);
  if (temperature !== undefined) out.water_temperature = /^\d+$/.test(temperature) ? `${temperature} °C` : temperature;

  const spin = text(resources, HREF_WASHER, `${SAMSUNG}spinLevel`);
  if (spin !== undefined) out.spin_level = spin;

  const rinses = number(field(resources, HREF_WASHER, `${SAMSUNG}rinseCycles`));
  if (rinses !== undefined) out.rinse_cycles = rinses;

  // The pickers, for each dial the machine lists the values of.
  for (const dial of WASH_DIALS) {
    const value = text(resources, HREF_WASHER, dialField(dial));
    if (value !== undefined && dialChoices(resources, dial).some((choice) => choice.id === value)) {
      out[DIAL_PICKERS[dial]] = value;
    }
  }

  return out;
}

/** What a program lets you change besides itself. */
export type WashDial = 'temperature' | 'spin' | 'rinses';
export const WASH_DIALS: readonly WashDial[] = ['temperature', 'spin', 'rinses'];

/** Each dial's picker on the device. */
export const DIAL_PICKERS: Record<WashDial, string> = {
  temperature: 'water_temperature_select',
  spin: 'spin_level_select',
  rinses: 'rinse_cycles_select',
};

/**
 * Each dial's field in `/washer/vs/0`, its option group in the program's
 * record, and the programs on which Samsung's app does not let you change
 * it although the record leaves a choice. Those are listed by course
 * table, as the codes mean other programs on another table. From
 * LocalThings (MIT).
 */
const DIALS: Record<WashDial, { name: string; kind: number; fixed: Record<string, readonly string[]> }> = {
  temperature: { name: 'WaterTemperature', kind: OPTION_WATER_TEMPERATURE, fixed: { Table_02: ['1C', '2B', '36', '29'] } },
  spin: { name: 'SpinLevel', kind: OPTION_SPIN, fixed: { Table_02: ['36', '29'] } },
  rinses: { name: 'RinseCycles', kind: OPTION_RINSE, fixed: { Table_02: ['29'] } },
};

const dialField = (dial: WashDial) => `${SAMSUNG}${DIALS[dial].name[0].toLowerCase()}${DIALS[dial].name.slice(1)}`;

/** A 95 °C wash rinses at least twice on these boards, whatever the program's record allows. */
const HOT_WASH_DEVICE_TYPES = ['0157', '0161', '0167', '0170'];
const HOT_WASH_MIN_RINSES = 2;

function deviceType(resources: Resources): string | undefined {
  const options = field(resources, HREF_COURSE, `${SAMSUNG}options`);
  const token = Array.isArray(options) ? options.find((o) => typeof o === 'string' && o.startsWith('DeviceType_')) : undefined;
  return typeof token === 'string' ? token.slice('DeviceType_'.length) : undefined;
}

const DIAL_NAMES: Record<string, { en: string; nl: string }> = {
  Cold: { en: 'Cold', nl: 'Koud' },
  None: { en: 'None', nl: 'Geen' },
  NoSpin: { en: 'No spin', nl: 'Niet centrifugeren' },
  RinseHold: { en: 'Rinse hold', nl: 'Spoelstop' },
};

function dialName(dial: WashDial, id: string, language: string): string {
  if (/^\d+$/.test(id)) {
    if (dial === 'temperature') return `${id} °C`;
    if (dial === 'spin') return `${id} ${language === 'nl' ? 'tpm' : 'rpm'}`;
    return id;
  }
  const names = DIAL_NAMES[id];
  return names ? (language === 'nl' ? names.nl : names.en) : id;
}

/**
 * The values the selected program takes for a dial, in the appliance's
 * order. A program that fixes the dial gives only its current value. Where
 * the appliance says nothing about the program, or allows nothing, as it
 * does on a downloaded program that brings its own, every value it has is
 * offered: it refuses what does not fit.
 */
export function dialChoices(resources: Resources, dial: WashDial, language = 'en'): { id: string; name: string }[] {
  const { name, kind, fixed } = DIALS[dial];
  const supported = field(resources, HREF_WASHER, `${SAMSUNG}supported${name}`);
  if (!Array.isArray(supported) || supported.length === 0) return [];
  const all = supported.filter((value): value is string => typeof value === 'string');
  const live = text(resources, HREF_WASHER, dialField(dial));
  const table = courseTable(resources, TABLE_HREFS);
  const course = courseCode(resources);

  let ids = all;
  if (live && all.includes(live) && table && course && fixed[table]?.includes(course)) {
    ids = [live];
  } else {
    const allowed = courseAllows(resources, kind);
    if (allowed && allowed.length > 0) {
      // The record speaks for the first eight entries only; the current value always stays.
      ids = all.filter((id, index) => allowed.includes(index) || index >= 8 || id === live);
    }
    if (
      dial === 'rinses' &&
      text(resources, HREF_WASHER, dialField('temperature')) === '95' &&
      HOT_WASH_DEVICE_TYPES.includes(deviceType(resources) ?? '')
    ) {
      const enough = ids.filter((id) => id === live || !/^\d+$/.test(id) || Number(id) >= HOT_WASH_MIN_RINSES);
      if (enough.length > 0) ids = enough;
    }
  }
  return ids.map((id) => ({ id, name: dialName(dial, id, language) }));
}

/** The write that sets a dial, or undefined for a value the program does not take. */
export function dialCommand(
  resources: Resources,
  dial: WashDial,
  id: string,
): { href: string; body: Record<string, string> } | undefined {
  if (!dialChoices(resources, dial).some((choice) => choice.id === id)) return undefined;
  return { href: HREF_WASHER, body: { [dialField(dial)]: id } };
}

export const WASHER: ApplianceType = {
  deviceType: 'oic.d.washer',
  observeHrefs: [HREF_STATE, HREF_POWER, HREF_WASHER, HREF_COURSE, HREF_KIDS_LOCK, HREF_REMOTE_CONTROL],
  map: mapWasher,
  courseCatalog: catalog,
  pickers: {
    ...PROGRAM_PICKER,
    water_temperature: DIAL_PICKERS.temperature,
    spin_level: DIAL_PICKERS.spin,
    rinse_cycles: DIAL_PICKERS.rinses,
  },
};
