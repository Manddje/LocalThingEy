/**
 * The older local interface on TCP 8888 (Samsung appliances from about 2018
 * to 2022), translated to the resources the OCF boards report, so the same
 * device mappings read it. Pure: no I/O.
 *
 * The bridge speaks the same vocabulary with bare field names and
 * `/devices/0/<resource>` paths. Two rules do most of the work: a field
 * takes the `x.com.samsung.da.` prefix, and a resource maps onto the href
 * its fields belong to on the OCF side. Ported from LocalThings'
 * legacy_http.py (MIT), without the oven, cooktop and usage-log parts.
 */
import type { Resources } from '../devices/common';

const PREFIX = 'x.com.samsung.da.';

export interface LegacyResource {
  /** The path segment under `/devices/0/`. */
  endpoint: string;
  /** The key the resource takes in the aggregate body, both directions. */
  wrapper: string;
  /** Where its fields land on the OCF side. */
  href: string;
  /** Fields that land on another href. */
  fanOut?: Record<string, string>;
  /** Fields that take another name. */
  rename?: Record<string, string>;
  /** A bare JSON list, carried as an `items` array. */
  asItems?: boolean;
  /** Fields reported as numbers, which the OCF side writes as strings. */
  numeric?: readonly string[];
  /** Lists packed into one comma-joined string. */
  joined?: readonly string[];
}

const RESOURCES: readonly LegacyResource[] = [
  {
    endpoint: 'operation',
    wrapper: 'Operation',
    href: '/operational/state/vs/0',
    fanOut: { power: '/power/vs/0', kidsLock: '/kidslock/vs/0' },
    numeric: ['progressPercentage'],
  },
  { endpoint: 'mode', wrapper: 'Mode', href: '/mode/vs/0', joined: ['supportedModes'] },
  { endpoint: 'washer', wrapper: 'Washer', href: '/washer/vs/0' },
  { endpoint: 'fridge', wrapper: 'Fridge', href: '/refrigeration/vs/0' },
  { endpoint: 'temperatures', wrapper: 'Temperatures', href: '/temperatures/vs/0', asItems: true, numeric: ['desired'] },
  { endpoint: 'doors', wrapper: 'Doors', href: '/doors/vs/0', asItems: true },
  { endpoint: 'wind', wrapper: 'Wind', href: '/airflow/vs/0', numeric: ['speedLevel'] },
  { endpoint: 'configuration', wrapper: 'Configuration', href: '/remotectrl/vs/0' },
  {
    endpoint: 'information',
    wrapper: 'Information',
    href: '/information/vs/0',
    rename: { modelID: 'modelNum', serialNumber: 'serialNum' },
  },
  { endpoint: 'diagnosis', wrapper: 'Diagnosis', href: '/diagnosis/vs/0' },
  { endpoint: 'alarms', wrapper: 'Alarms', href: '/alarms/vs/0', asItems: true },
  { endpoint: 'sensors', wrapper: 'Sensors', href: '/sensors/vs/0', asItems: true, rename: { values: 'value' } },
  { endpoint: 'consumables', wrapper: 'Consumables', href: '/consumable/vs/0', asItems: true },
  {
    endpoint: 'humidity',
    wrapper: 'Humidity',
    href: '/humidity/vs/0',
    rename: { current: 'humidity', desired: 'desiredHumidity' },
    numeric: ['desired'],
  },
];

// A washer's, dryer's or dishwasher's Mode is its cycle (`Course_XX`), which
// the OCF boards serve on /course/vs/0.
const COURSE: LegacyResource = { endpoint: 'mode', wrapper: 'Mode', href: '/course/vs/0' };
// A Configuration that holds only the region; on /remotectrl/vs/0 it would
// read as remote control off.
const REGION: LegacyResource = { endpoint: 'configuration', wrapper: 'Configuration', href: '/configuration/vs/0' };

const BY_TYPE: Record<string, readonly LegacyResource[]> = {
  Washer: [COURSE],
  Dryer: [COURSE],
  Dishwasher: [COURSE, { endpoint: 'washer', wrapper: 'Washer', href: '/dishwasher/vs/0' }],
  Air_Conditioner: [REGION],
  Air_Purifier: [REGION],
  Refrigerator: [REGION],
};

/** The resource table for an appliance whose record reports `deviceType`. */
export function tableFor(deviceType: string | undefined): readonly LegacyResource[] {
  const overrides = new Map((BY_TYPE[deviceType ?? ''] ?? []).map((resource) => [resource.wrapper, resource]));
  return RESOURCES.map((resource) => overrides.get(resource.wrapper) ?? resource);
}

/** The OCF device type for the record's own `type`, for the drivers' check. */
export const OCF_TYPES: Record<string, string> = {
  Washer: 'oic.d.washer',
  Dryer: 'oic.d.dryer',
  Dishwasher: 'oic.d.dishwasher',
  Refrigerator: 'oic.d.refrigerator',
  Air_Conditioner: 'oic.d.airconditioner',
  Air_Purifier: 'oic.d.airpurifier',
};

type Json = Record<string, unknown>;

function isMap(value: unknown): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Responses to wrapper-keyed bodies. Takes the aggregate `{"Device": {...}}`,
 * the plural `{"Devices": [{...}]}` and a single resource's own
 * `{"Configuration": {...}}`.
 */
export function unwrap(...responses: unknown[]): Json {
  const out: Json = {};
  for (const response of responses) {
    if (!isMap(response)) continue;
    let device = response.Device;
    if (device === undefined && Array.isArray(response.Devices)) device = response.Devices[0];
    Object.assign(out, isMap(device) ? device : response);
  }
  return out;
}

function canonicalName(name: string, rename: Record<string, string> = {}): string {
  return PREFIX + (rename[name] ?? name);
}

function canonicalValue(value: unknown, rename: Record<string, string> = {}): unknown {
  if (isMap(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [canonicalName(key, rename), canonicalValue(inner, rename)]));
  }
  if (Array.isArray(value)) return value.map((inner) => canonicalValue(inner, rename));
  return value;
}

/** `["a,b,a"]` to `["a", "b"]`. */
function splitJoined(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const out: unknown[] = [];
  for (const entry of value) {
    for (const part of typeof entry === 'string' ? entry.split(',').map((piece) => piece.trim()) : [entry]) {
      if (part !== '' && !out.includes(part)) out.push(part);
    }
  }
  return out;
}

/** Wrapper-keyed bodies to resources by href. A wrapper not reported is absent. */
export function toResources(bodies: Json, table: readonly LegacyResource[]): Resources {
  const out: Record<string, Json> = {};
  for (const resource of table) {
    const body = bodies[resource.wrapper];
    if (body === undefined || body === null) continue;
    if (resource.asItems) {
      if (Array.isArray(body)) out[resource.href] = { [`${PREFIX}items`]: body.map((item) => canonicalValue(item, resource.rename)) };
      continue;
    }
    if (!isMap(body)) continue;
    for (const [name, raw] of Object.entries(body)) {
      const value = resource.joined?.includes(name) ? splitJoined(raw) : raw;
      const href = resource.fanOut?.[name] ?? resource.href;
      (out[href] ??= {})[canonicalName(name, resource.rename)] = canonicalValue(value, resource.rename);
    }
  }
  return out;
}

// Families that serve no course-table resource: the table is declared here so
// course codes get names. Measured by LocalThings' owners per family.
const FAMILY_COURSE_TABLES: Record<string, [string, string]> = {
  TP6X_WASHER: ['/st/washercourse/vs/0', 'Table_00'],
  WW9000HE: ['/st/washercourse/vs/0', 'Table_00'],
  TP6X_DRYER: ['/st/dryercourse/vs/0', 'Table_00'],
  TP6X_DRYER_DRUM: ['/st/dryercourse/vs/0', 'Table_00'],
  TP6X_DRYER_TOPLOAD: ['/st/dryercourse/vs/0', 'Table_00'],
};

/** A family as the tables key it: no capacity suffix (`_16K`) or "(...)" part. */
export function familyKey(family: string | undefined): string {
  return (family ?? '').split('(', 1)[0].replace(/_\d+K$/, '');
}

export function courseTable(family: string | undefined): Resources {
  const entry = FAMILY_COURSE_TABLES[familyKey(family)];
  return entry ? { [entry[0]]: { [`${PREFIX}st.courseTable`]: entry[1] } } : {};
}

function bare(name: string): string {
  return name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name;
}

function wireValue(value: unknown, numeric: readonly string[], name = ''): unknown {
  if (isMap(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [bare(key), wireValue(inner, numeric, bare(key))]));
  }
  if (Array.isArray(value)) return value.map((inner) => wireValue(inner, numeric));
  if (numeric.includes(name) && typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return value;
}

function wireField(href: string, name: string, table: readonly LegacyResource[]): [LegacyResource, string] | undefined {
  const field = bare(name);
  for (const resource of table) {
    for (const [wire, target] of Object.entries(resource.fanOut ?? {})) {
      if (target === href && wire === field) return [resource, wire];
    }
    if (resource.href !== href) continue;
    for (const [wire, canonical] of Object.entries(resource.rename ?? {})) {
      if (canonical === field) return [resource, wire];
    }
    return [resource, field];
  }
  return undefined;
}

/**
 * One OCF write (href and body) as the aggregate `{"Device": {...}}` body the
 * bridge takes at `/devices/0`. Fields no resource carries are dropped; an
 * empty `Device` means nothing could be translated.
 */
export function toWrite(href: string, patch: Json, table: readonly LegacyResource[]): { Device: Json } {
  const device: Json = {};
  const listed = table.find((resource) => resource.asItems && resource.href === href);
  for (const [name, value] of Object.entries(patch)) {
    if (listed) {
      // The list is the wrapper's whole body.
      if (name === `${PREFIX}items` && Array.isArray(value)) device[listed.wrapper] = wireValue(value, listed.numeric ?? []);
      continue;
    }
    const target = wireField(href, name, table);
    if (!target) continue;
    const [resource, wire] = target;
    ((device[resource.wrapper] ??= {}) as Json)[wire] = wireValue(value, resource.numeric ?? [], wire);
  }
  return { Device: device };
}

/** The resource a canonical href belongs to, fanned-out hrefs included. */
export function resourceFor(href: string, table: readonly LegacyResource[]): LegacyResource | undefined {
  return (
    table.find((resource) => resource.href === href) ??
    table.find((resource) => Object.values(resource.fanOut ?? {}).includes(href))
  );
}

/** Types that take each resource on its own endpoint rather than the aggregate. */
const PER_ENDPOINT_TYPES = new Set(['Air_Conditioner']);

/**
 * The HTTP path and body for one translated write. Most types take the
 * aggregate at `/devices/0`. An air conditioner takes Operation there
 * unwrapped, and Mode, Wind and one Temperatures item on their own endpoints
 * (measured on a TP6X_RAC_16K).
 */
export function writeTarget(
  href: string,
  aggregate: { Device: Json },
  deviceType: string | undefined,
  table: readonly LegacyResource[],
): { path: string; body: unknown } | undefined {
  const base = '/devices/0';
  if (!PER_ENDPOINT_TYPES.has(deviceType ?? '')) return { path: base, body: aggregate };
  const resource = resourceFor(href, table);
  if (!resource) return undefined;
  const wire = aggregate.Device[resource.wrapper];
  if (resource.endpoint === 'operation') return isMap(wire) ? { path: base, body: { [resource.wrapper]: wire } } : undefined;
  if (resource.endpoint === 'temperatures') {
    if (!Array.isArray(wire) || wire.length !== 1 || !isMap(wire[0])) return undefined;
    const { id, ...item } = wire[0];
    return id === undefined ? undefined : { path: `${base}/temperatures/${String(id)}`, body: item };
  }
  if (resource.endpoint === 'mode' || resource.endpoint === 'wind') {
    return isMap(wire) ? { path: `${base}/${resource.endpoint}`, body: wire } : undefined;
  }
  return { path: base, body: aggregate };
}
