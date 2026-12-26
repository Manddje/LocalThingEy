/**
 * Tumble dryers. Field meanings follow LocalThings' dryer and laundry
 * tables (MIT).
 */
import { ApplianceType, HREF_KIDS_LOCK, HREF_POWER, HREF_REMOTE_CONTROL, Resources, SAMSUNG, Values, text } from './common';
import { HREF_COURSE, HREF_STATE, courseName, courseTable, mapCycle, PROGRAM_PICKER } from './cycle';

const HREF_DRYER = '/washer/vs/0';
// Some boards put a dryer's course table on the washer resource.
const TABLE_HREFS = ['/st/dryercourse/vs/0', '/st/washercourse/vs/0'];

const DRY_LEVELS: Record<string, { en: string; nl: string }> = {
  None: { en: 'None', nl: 'Geen' },
  Damp: { en: 'Damp', nl: 'Vochtig' },
  Less: { en: 'Less dry', nl: 'Minder droog' },
  Normal: { en: 'Normal', nl: 'Normaal' },
  More: { en: 'More dry', nl: 'Extra droog' },
  Very: { en: 'Very dry', nl: 'Zeer droog' },
  Cupboard: { en: 'Cupboard dry', nl: 'Kastdroog' },
};

function catalog(resources: Resources): string | undefined {
  const table = courseTable(resources, TABLE_HREFS);
  return table && `dryer_cycle_${table.toLowerCase()}`;
}

export function mapDryer(resources: Resources, language = 'en'): Values {
  const out = mapCycle(resources, courseName(resources, catalog(resources), language));

  const level = text(resources, HREF_DRYER, `${SAMSUNG}dryLevel`);
  if (level !== undefined) {
    const names = DRY_LEVELS[level];
    out.dry_level = names ? (language === 'nl' ? names.nl : names.en) : level;
  }

  const wrinkle = text(resources, HREF_DRYER, `${SAMSUNG}wrinklePrevent`);
  if (wrinkle !== undefined) out.wrinkle_prevent = wrinkle === 'On';

  return out;
}

export const DRYER: ApplianceType = {
  deviceType: 'oic.d.dryer',
  observeHrefs: [HREF_STATE, HREF_POWER, HREF_DRYER, HREF_COURSE, HREF_KIDS_LOCK, HREF_REMOTE_CONTROL],
  map: mapDryer,
  courseCatalog: catalog,
  pickers: PROGRAM_PICKER,
};
