/**
 * Dishwashers. Field meanings follow LocalThings' dishwasher tables (MIT).
 */
import { COURSES } from './courses';
import { ApplianceType, HREF_KIDS_LOCK, HREF_POWER, HREF_REMOTE_CONTROL, Resources, Values, consumerModel } from './common';
import { HREF_COURSE, HREF_STATE, courseName, mapCycle, PROGRAM_PICKER } from './cycle';

/**
 * Course names differ by model; a model with its own catalog uses it, every
 * other model the shared one. Dishwashers report no course table.
 */
function catalog(resources: Resources): string {
  const model = consumerModel(resources)?.toLowerCase();
  const own = model && `dishwasher_cycle_${model}`;
  return own && COURSES[own] ? own : 'dishwasher_cycle';
}

export function mapDishwasher(resources: Resources, language = 'en'): Values {
  return mapCycle(resources, courseName(resources, catalog(resources), language));
}

export const DISHWASHER: ApplianceType = {
  deviceType: 'oic.d.dishwasher',
  observeHrefs: [HREF_STATE, HREF_POWER, HREF_COURSE, HREF_KIDS_LOCK, HREF_REMOTE_CONTROL],
  map: mapDishwasher,
  courseCatalog: catalog,
  pickers: PROGRAM_PICKER,
};
