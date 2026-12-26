/**
 * Washing machines, washer-dryers included. Field meanings follow
 * LocalThings' washer and laundry tables (MIT).
 */
import { ApplianceType, HREF_KIDS_LOCK, HREF_POWER, HREF_REMOTE_CONTROL, Resources, SAMSUNG, Values, field, number, text } from './common';
import { HREF_COURSE, HREF_STATE, OPTION_WATER_TEMPERATURE, courseAllows, courseCode, courseName, courseTable, mapCycle } from './cycle';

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

  return out;
}

/**
 * Courses whose temperature Samsung's app does not let you change, although
 * the course's own table leaves a choice. By course table, as the codes
 * mean other courses on another table. From LocalThings (MIT).
 */
const FIXED_TEMPERATURE: Record<string, readonly string[]> = { Table_02: ['1C', '2B', '36', '29'] };

function temperatureName(id: string, language: string): string {
  if (/^\d+$/.test(id)) return `${id} °C`;
  if (id === 'Cold') return language === 'nl' ? 'Koud' : 'Cold';
  if (id === 'None') return language === 'nl' ? 'Geen' : 'None';
  return id;
}

/**
 * The water temperatures the selected program takes, in the appliance's
 * order. A program that fixes its temperature gives only that one. Where
 * the appliance says nothing about the program, or allows nothing, as it
 * does on a downloaded program that brings its own, every temperature it
 * has is offered: it refuses what does not fit.
 */
export function temperatureChoices(resources: Resources, language = 'en'): { id: string; name: string }[] {
  const supported = field(resources, HREF_WASHER, `${SAMSUNG}supportedWaterTemperature`);
  if (!Array.isArray(supported) || supported.length === 0) return [];
  const all = supported.filter((value): value is string => typeof value === 'string');
  const live = text(resources, HREF_WASHER, `${SAMSUNG}waterTemperature`);
  const table = courseTable(resources, TABLE_HREFS);
  const course = courseCode(resources);

  let ids = all;
  if (live && all.includes(live) && table && course && FIXED_TEMPERATURE[table]?.includes(course)) {
    ids = [live];
  } else {
    const allowed = courseAllows(resources, OPTION_WATER_TEMPERATURE);
    if (allowed && allowed.length > 0) {
      // The table speaks for the first eight entries only; the selected one always stays.
      ids = all.filter((id, index) => allowed.includes(index) || index >= 8 || id === live);
    }
  }
  return ids.map((id) => ({ id, name: temperatureName(id, language) }));
}

/** The write that sets the water temperature, or undefined for one the program does not take. */
export function temperatureCommand(
  resources: Resources,
  id: string,
): { href: string; body: Record<string, string> } | undefined {
  if (!temperatureChoices(resources).some((choice) => choice.id === id)) return undefined;
  return { href: HREF_WASHER, body: { [`${SAMSUNG}waterTemperature`]: id } };
}

export const WASHER: ApplianceType = {
  deviceType: 'oic.d.washer',
  observeHrefs: [HREF_STATE, HREF_POWER, HREF_WASHER, HREF_COURSE, HREF_KIDS_LOCK, HREF_REMOTE_CONTROL],
  map: mapWasher,
  courseCatalog: catalog,
};
