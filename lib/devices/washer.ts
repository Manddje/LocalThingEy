/**
 * Washing machines, washer-dryers included. Field meanings follow
 * LocalThings' washer and laundry tables (MIT).
 */
import { ApplianceType, HREF_KIDS_LOCK, HREF_POWER, HREF_REMOTE_CONTROL, Resources, SAMSUNG, Values, field, number, text } from './common';
import { HREF_COURSE, HREF_STATE, courseName, courseTable, mapCycle } from './cycle';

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

export const WASHER: ApplianceType = {
  deviceType: 'oic.d.washer',
  observeHrefs: [HREF_STATE, HREF_POWER, HREF_WASHER, HREF_COURSE, HREF_KIDS_LOCK, HREF_REMOTE_CONTROL],
  map: mapWasher,
  courseCatalog: catalog,
};
