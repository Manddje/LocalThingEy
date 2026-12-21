/**
 * Air conditioners. Field meanings and write channels follow LocalThings'
 * air conditioner tables and climate entity (MIT).
 */
import { ApplianceType, HREF_POWER, Resources, SAMSUNG, Values, celsius, mapEnergy, number, rep, text } from './common';

const HREF_MODE = '/mode/vs/0';
const HREF_TEMPERATURES = '/temperatures/vs/0';
const HREF_TEMPERATURES_INDOOR = '/temperatures/indoor/vs/0';
const HREF_TEMPERATURE_CURRENT = '/temperature/current/0';
const HREF_TEMPERATURE_DESIRED = '/temperature/desired/0';
const HREF_TEMPERATURE_CONTROL = '/temperature/control/vs/0';
const HREF_HUMIDITY = '/humidity/vs/0';
const HREF_WIND = '/wind/strength/vs/0';
/** Where boards on the older 8888 interface keep the fan, as a level 0 (auto) to 4. */
const HREF_AIRFLOW = '/airflow/vs/0';
const AIRFLOW_NAMES: Record<string, string> = { '0': 'Auto', '1': 'Low', '2': 'Medium', '3': 'High', '4': 'Turbo' };

/** The values of the `ac_mode` capability. */
export const AC_MODES = ['auto', 'cool', 'dry', 'fan', 'heat'] as const;
export type AcMode = (typeof AC_MODES)[number];

/**
 * Device mode codes by `ac_mode`. The first code a unit supports is the one
 * written; the rest are read as that mode too.
 */
const MODE_CODES: Record<AcMode, string[]> = {
  auto: ['Auto', 'AIComfort'],
  cool: ['Cool', 'CoolClean'],
  dry: ['Dry', 'DryClean', 'IndoorDehumidification'],
  fan: ['Wind', 'Fan', 'Purification', 'Ventilation', 'SmartVentilation', 'AutoVentilation', 'FreshAirIntake', 'IndoorPurification'],
  heat: ['Heat', 'HeatClean'],
};

/** Fan levels above `auto`, as `ac_fan_speed` ids. */
export const FAN_LEVELS = ['auto', '1', '2', '3', '4', '5', '6'];

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function first(value: unknown): string | undefined {
  return Array.isArray(value) ? (typeof value[0] === 'string' ? value[0] : undefined) : typeof value === 'string' ? value : undefined;
}

export function modeOf(code: string | undefined): AcMode | undefined {
  if (!code) return undefined;
  return AC_MODES.find((mode) => MODE_CODES[mode].includes(code));
}

/** The modes the unit supports, as `ac_mode` ids. */
export function supportedModes(resources: Resources): AcMode[] {
  const codes = list(rep(resources, HREF_MODE)?.[`${SAMSUNG}supportedModes`]);
  return AC_MODES.filter((mode) => MODE_CODES[mode].some((code) => codes.includes(code)));
}

interface Setpoint {
  current?: number;
  desired?: number;
  minimum?: number;
  maximum?: number;
  step: number;
  fahrenheit: boolean;
  channel: 'ocf' | 'items' | 'indoor';
}

function vendorItem(resources: Resources): Record<string, unknown> | undefined {
  const items = rep(resources, HREF_TEMPERATURES)?.[`${SAMSUNG}items`];
  if (Array.isArray(items) && items[0] && typeof items[0] === 'object') return items[0] as Record<string, unknown>;
  return undefined;
}

function isFahrenheit(unit: unknown): boolean {
  return typeof unit === 'string' && unit.toUpperCase().startsWith('F');
}

/**
 * The unit's temperatures, in its own unit, and where its setpoint is
 * written. Boards with the OCF current/desired pair honour that pair and
 * ignore the vendor list; the others are the reverse. A multi-indoor
 * system unit keeps them on a flat vendor resource.
 */
export function setpoint(resources: Resources): Setpoint | undefined {
  const control = rep(resources, HREF_TEMPERATURE_CONTROL);
  const item = vendorItem(resources);
  const indoor = rep(resources, HREF_TEMPERATURES_INDOOR);
  const step =
    number(control?.increment) ??
    number(control?.[`${SAMSUNG}increment`]) ??
    number(item?.[`${SAMSUNG}increment`]) ??
    number(indoor?.[`${SAMSUNG}increment`]) ??
    1;

  const current = rep(resources, HREF_TEMPERATURE_CURRENT);
  if (current) {
    const desired = rep(resources, HREF_TEMPERATURE_DESIRED);
    const range = desired?.range ?? current.range;
    return {
      current: number(current.temperature),
      desired: number(desired?.temperature) ?? number(item?.[`${SAMSUNG}desired`]),
      minimum: Array.isArray(range) ? number(range[0]) : number(item?.[`${SAMSUNG}minimum`]),
      maximum: Array.isArray(range) ? number(range[1]) : number(item?.[`${SAMSUNG}maximum`]),
      step,
      fahrenheit: isFahrenheit(current.units ?? desired?.units),
      channel: 'ocf',
    };
  }
  const source = item ?? indoor;
  if (!source) return undefined;
  return {
    current: number(source[`${SAMSUNG}current`]),
    desired: number(source[`${SAMSUNG}desired`]),
    minimum: number(source[`${SAMSUNG}minimum`]),
    maximum: number(source[`${SAMSUNG}maximum`]),
    step,
    fahrenheit: isFahrenheit(source[`${SAMSUNG}unit`]),
    channel: item ? 'items' : 'indoor',
  };
}

function toCelsius(value: number, fahrenheit: boolean): number {
  return celsius(value, fahrenheit ? 'F' : 'C');
}

/** The setpoint range in °C, for the capability's min, max and step. */
export function setpointRange(resources: Resources): { min: number; max: number; step: number } | undefined {
  const temperatures = setpoint(resources);
  if (!temperatures || temperatures.minimum === undefined || temperatures.maximum === undefined) return undefined;
  const { fahrenheit } = temperatures;
  return {
    min: toCelsius(temperatures.minimum, fahrenheit),
    max: toCelsius(temperatures.maximum, fahrenheit),
    step: fahrenheit ? 0.5 : temperatures.step,
  };
}

interface Fan {
  href: string;
  /** The field a level is written to; a list (`modes`) or a plain value. */
  field: string;
  codes: string[];
  names: string[];
  current?: string;
}

function fan(resources: Resources): Fan | undefined {
  const wind = rep(resources, HREF_WIND);
  if (wind) {
    const codes = list(wind[`${SAMSUNG}supportedModes`]);
    const names = list(wind[`${SAMSUNG}modesName`]);
    return {
      href: HREF_WIND,
      field: `${SAMSUNG}modes`,
      codes,
      names: names.length === codes.length ? names : codes,
      current: first(wind[`${SAMSUNG}modes`]),
    };
  }
  const airflow = rep(resources, HREF_AIRFLOW);
  if (!airflow || airflow[`${SAMSUNG}speedLevel`] === undefined) return undefined;
  // Older boards list no levels; the scale is then the whole 0 to 4.
  const listed = (Array.isArray(airflow[`${SAMSUNG}supportedSpeedLevels`]) ? (airflow[`${SAMSUNG}supportedSpeedLevels`] as unknown[]) : [])
    .map(String)
    .filter((code) => code in AIRFLOW_NAMES);
  const codes = listed.length ? listed : Object.keys(AIRFLOW_NAMES);
  return {
    href: HREF_AIRFLOW,
    field: `${SAMSUNG}speedLevel`,
    codes,
    names: codes.map((code) => AIRFLOW_NAMES[code]),
    current: String(airflow[`${SAMSUNG}speedLevel`]),
  };
}

/**
 * Fan speeds as `ac_fan_speed` ids with the unit's own names: `auto`, then
 * `1` up for the levels in the unit's order. Units name their levels Low,
 * Mid, High, Turbo or 1 to 5 and Max, so the levels are numbered.
 */
export function fanSpeeds(resources: Resources): { id: string; name: string; code: string }[] {
  const state = fan(resources);
  if (!state) return [];
  const out: { id: string; name: string; code: string }[] = [];
  let level = 0;
  state.codes.forEach((code, index) => {
    const name = state.names[index] ?? code;
    if (name.toLowerCase() === 'auto') out.push({ id: 'auto', name, code });
    else if (level < FAN_LEVELS.length - 1) out.push({ id: FAN_LEVELS[++level], name, code });
  });
  return out;
}

function humidity(resources: Resources): number | undefined {
  const value = rep(resources, HREF_HUMIDITY);
  if (!value) return undefined;
  if (`${SAMSUNG}fivepercentHumidity` in value) return number(value[`${SAMSUNG}fivepercentHumidity`]);
  // Without the rounded field, 0 means the unit is not measuring.
  const plain = number(value[`${SAMSUNG}humidity`]);
  return plain ? plain : undefined;
}

export function mapAircon(resources: Resources): Values {
  const out: Values = {};

  const power = text(resources, HREF_POWER, `${SAMSUNG}power`);
  if (power !== undefined) out.onoff = power === 'On';

  const mode = modeOf(first(rep(resources, HREF_MODE)?.[`${SAMSUNG}modes`]));
  if (mode) out.ac_mode = mode;

  const temperatures = setpoint(resources);
  if (temperatures?.current !== undefined) {
    out.measure_temperature = toCelsius(temperatures.current, temperatures.fahrenheit);
  }
  if (temperatures?.desired !== undefined) {
    out.target_temperature = toCelsius(temperatures.desired, temperatures.fahrenheit);
  }

  const relative = humidity(resources);
  if (relative !== undefined) out.measure_humidity = relative;

  const state = fan(resources);
  if (state) {
    const speed = fanSpeeds(resources).find((entry) => entry.code === state.current);
    out.ac_fan_speed = speed ? speed.id : null;
  }

  mapEnergy(resources, out);
  return out;
}

export type Write = { href: string; body: Record<string, unknown> };

export function powerCommand(on: boolean): Write {
  return { href: HREF_POWER, body: { [`${SAMSUNG}power`]: on ? 'On' : 'Off' } };
}

/** The write for `mode`, with the unit's own code for it, or undefined if it has none. */
export function modeCommand(resources: Resources, mode: AcMode): Write | undefined {
  const supported = list(rep(resources, HREF_MODE)?.[`${SAMSUNG}supportedModes`]);
  const current = first(rep(resources, HREF_MODE)?.[`${SAMSUNG}modes`]);
  // A unit already in a code for this mode keeps it: a ventilator's modes
  // are all `fan`, and must not be swapped for one another.
  const code = modeOf(current) === mode ? current : MODE_CODES[mode].find((candidate) => supported.includes(candidate));
  return code ? { href: HREF_MODE, body: { [`${SAMSUNG}modes`]: [code] } } : undefined;
}

/** The setpoint write for `target` °C, rounded to the unit's step. */
export function temperatureCommand(resources: Resources, target: number): Write | undefined {
  const temperatures = setpoint(resources);
  if (!temperatures) return undefined;
  const native = temperatures.fahrenheit ? (target * 9) / 5 + 32 : target;
  const step = temperatures.fahrenheit ? 1 : temperatures.step > 0 ? temperatures.step : 1;
  const value = Math.round(Math.round(native / step) * step * 100) / 100;
  switch (temperatures.channel) {
    case 'ocf':
      return { href: HREF_TEMPERATURE_DESIRED, body: { temperature: value } };
    case 'items':
      return {
        href: HREF_TEMPERATURES,
        body: { [`${SAMSUNG}items`]: [{ [`${SAMSUNG}id`]: '0', [`${SAMSUNG}desired`]: String(value) }] },
      };
    case 'indoor':
      return { href: HREF_TEMPERATURES_INDOOR, body: { [`${SAMSUNG}desired`]: String(value) } };
  }
}

/** The write for fan speed `id` (`auto`, `1` …), or undefined if the unit has no such level. */
export function fanCommand(resources: Resources, id: string): Write | undefined {
  const state = fan(resources);
  const speed = fanSpeeds(resources).find((entry) => entry.id === id);
  return state && speed ? { href: state.href, body: { [state.field]: speed.code } } : undefined;
}

export function isOn(resources: Resources): boolean {
  return text(resources, HREF_POWER, `${SAMSUNG}power`) === 'On';
}

export const AIRCON: ApplianceType = {
  deviceType: 'oic.d.airconditioner',
  observeHrefs: [
    HREF_POWER,
    HREF_MODE,
    HREF_TEMPERATURES,
    HREF_TEMPERATURE_CURRENT,
    HREF_TEMPERATURE_DESIRED,
    HREF_HUMIDITY,
    HREF_WIND,
  ],
  map: mapAircon,
};
