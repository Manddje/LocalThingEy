/**
 * Refrigerators and freezers. Field meanings follow LocalThings'
 * refrigerator tables (MIT).
 */
import { ApplianceType, Resources, SAMSUNG, Values, bool, celsius, mapEnergy, number, rep, text } from './common';

export type Zone = 'fridge' | 'freezer';

const HREF_TEMPERATURES = '/temperatures/vs/0';
const HREF_REFRIGERATION = '/refrigeration/vs/0';

/** Item ids in `/temperatures/vs/0`, and the zone names in the per-zone hrefs. */
const ZONES: Record<Zone, { id: string; ocf: string; doors: string[] }> = {
  freezer: { id: '0', ocf: 'freezer', doors: ['/door/freezer/0', '/door/onedoorfreezer/vs/0'] },
  fridge: { id: '1', ocf: 'cooler', doors: ['/door/cooler/0'] },
};

/** One compartment's temperatures, in the appliance's own unit. */
export interface ZoneTemperature {
  current?: number;
  desired?: number;
  minimum?: number;
  maximum?: number;
  fahrenheit: boolean;
  /** Whether the setpoint is written through `/temperatures/vs/0`. */
  viaItems: boolean;
}

function items(resources: Resources, href: string): Record<string, unknown>[] {
  const list = rep(resources, href)?.[`${SAMSUNG}items`];
  return Array.isArray(list) ? list.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object') : [];
}

function isFahrenheit(unit: unknown): boolean {
  return typeof unit === 'string' && unit.toUpperCase().startsWith('F');
}

/**
 * A compartment's temperatures. The vendor list is preferred: on some
 * models only a write there takes effect. Boards without it, or without
 * this compartment in it, report the per-zone OCF resources.
 */
export function zoneTemperature(resources: Resources, zone: Zone): ZoneTemperature | undefined {
  const { id, ocf } = ZONES[zone];
  const item = items(resources, HREF_TEMPERATURES).find((entry) => entry[`${SAMSUNG}id`] === id);
  const fromItem = item && {
    current: number(item[`${SAMSUNG}current`]),
    desired: number(item[`${SAMSUNG}desired`]),
    minimum: number(item[`${SAMSUNG}minimum`]),
    maximum: number(item[`${SAMSUNG}maximum`]),
    fahrenheit: isFahrenheit(item[`${SAMSUNG}unit`]),
    viaItems: true,
  };
  if (fromItem && (fromItem.current !== undefined || fromItem.desired !== undefined)) return fromItem;

  const current = rep(resources, `/temperature/current/${ocf}/0`);
  const desired = rep(resources, `/temperature/desired/${ocf}/0`);
  if (!current && !desired) return undefined;
  const range = desired?.range ?? current?.range;
  return {
    current: number(current?.temperature),
    desired: number(desired?.temperature),
    minimum: Array.isArray(range) ? number(range[0]) : undefined,
    maximum: Array.isArray(range) ? number(range[1]) : undefined,
    // The OCF resources default to Fahrenheit when they leave the unit out.
    fahrenheit: isFahrenheit(desired?.units ?? current?.units ?? 'F'),
    viaItems: false,
  };
}

function toCelsius(value: number, fahrenheit: boolean): number {
  return celsius(value, fahrenheit ? 'F' : 'C');
}

/** The setpoint range in °C, for the capability's min and max. */
export function setpointRange(resources: Resources, zone: Zone): { min: number; max: number; step: number } | undefined {
  const temperature = zoneTemperature(resources, zone);
  if (!temperature || temperature.minimum === undefined || temperature.maximum === undefined) return undefined;
  const { fahrenheit } = temperature;
  return {
    min: toCelsius(temperature.minimum, fahrenheit),
    max: toCelsius(temperature.maximum, fahrenheit),
    step: fahrenheit ? 0.5 : 1,
  };
}

function doorOpen(resources: Resources, href: string): boolean | undefined {
  const value = rep(resources, href);
  const state = value?.openState ?? value?.[`${SAMSUNG}openState`];
  return typeof state === 'string' ? state === 'Open' : undefined;
}

export function mapFridge(resources: Resources): Values {
  const out: Values = {};

  for (const zone of ['fridge', 'freezer'] as Zone[]) {
    const temperature = zoneTemperature(resources, zone);
    if (temperature?.current !== undefined) {
      out[`measure_temperature.${zone}`] = toCelsius(temperature.current, temperature.fahrenheit);
    }
    if (temperature?.desired !== undefined) {
      out[`target_temperature.${zone}`] = toCelsius(temperature.desired, temperature.fahrenheit);
    }
    for (const href of ZONES[zone].doors) {
      const open = doorOpen(resources, href);
      if (open !== undefined) out[`alarm_contact.${zone}`] = open;
    }
  }

  // Any door: the per-zone resources, every door in the vendor list, and
  // doors of other compartments (flex zone, single door).
  const doors = [
    ...Object.keys(resources).filter((href) => href.startsWith('/door/')).map((href) => doorOpen(resources, href)),
    ...items(resources, '/doors/vs/0').map((item) => {
      const state = item[`${SAMSUNG}openState`];
      return typeof state === 'string' ? state === 'Open' : undefined;
    }),
  ].filter((open): open is boolean => open !== undefined);
  if (doors.length > 0) out.alarm_contact = doors.some(Boolean);

  const rapidFridge = bool(text(resources, HREF_REFRIGERATION, `${SAMSUNG}rapidFridge`));
  if (rapidFridge !== undefined) out.power_cool = rapidFridge;
  const rapidFreezing = bool(text(resources, HREF_REFRIGERATION, `${SAMSUNG}rapidFreezing`));
  if (rapidFreezing !== undefined) out.power_freeze = rapidFreezing;

  mapEnergy(resources, out);
  return out;
}

/**
 * What a compartment is really set to when asked for `target` °C: the
 * appliance takes whole degrees of its own unit, within its own range.
 * Undefined without a setpoint.
 */
export function setpointTarget(
  resources: Resources,
  zone: Zone,
  target: number,
): { value: number; celsius: number; allowed: boolean; min?: number; max?: number } | undefined {
  const temperature = zoneTemperature(resources, zone);
  if (!temperature || temperature.desired === undefined || !Number.isFinite(target)) return undefined;
  const { fahrenheit, minimum, maximum } = temperature;
  const value = Math.round(fahrenheit ? (target * 9) / 5 + 32 : target);
  return {
    value,
    celsius: toCelsius(value, fahrenheit),
    allowed: (minimum === undefined || value >= minimum) && (maximum === undefined || value <= maximum),
    min: minimum === undefined ? undefined : toCelsius(minimum, fahrenheit),
    max: maximum === undefined ? undefined : toCelsius(maximum, fahrenheit),
  };
}

/** The write that sets a compartment to `target` °C, or undefined without a setpoint. */
export function setpointCommand(
  resources: Resources,
  zone: Zone,
  target: number,
): { href: string; body: Record<string, unknown> } | undefined {
  const temperature = zoneTemperature(resources, zone);
  const value = setpointTarget(resources, zone, target)?.value;
  if (!temperature || value === undefined) return undefined;
  if (temperature.viaItems) {
    return {
      href: HREF_TEMPERATURES,
      body: { [`${SAMSUNG}items`]: [{ [`${SAMSUNG}id`]: ZONES[zone].id, [`${SAMSUNG}desired`]: String(value) }] },
    };
  }
  return { href: `/temperature/desired/${ZONES[zone].ocf}/0`, body: { temperature: value } };
}

/** The write that turns rapid cooling (`fridge`) or rapid freezing on or off. */
export function rapidCommand(zone: Zone, on: boolean): { href: string; body: Record<string, string> } {
  const name = zone === 'fridge' ? 'rapidFridge' : 'rapidFreezing';
  return { href: HREF_REFRIGERATION, body: { [`${SAMSUNG}${name}`]: on ? 'On' : 'Off' } };
}

export const FRIDGE: ApplianceType = {
  deviceType: 'oic.d.refrigerator',
  observeHrefs: [
    '/door/cooler/0',
    '/door/freezer/0',
    '/doors/vs/0',
    HREF_TEMPERATURES,
    '/temperature/current/cooler/0',
    '/temperature/current/freezer/0',
    HREF_REFRIGERATION,
  ],
  map: mapFridge,
};
