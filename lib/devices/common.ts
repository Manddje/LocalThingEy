/**
 * Reading Samsung resources, shared by every appliance type. Pure: no Homey
 * and no network, so each type's mapping is tested against resource dumps.
 */

/** Every resource the appliance reported, by href. */
export type Resources = Record<string, unknown>;
export type CapabilityValue = string | number | boolean | null;
export type Values = Record<string, CapabilityValue>;

/** What a driver needs to know about one kind of appliance. */
export interface ApplianceType {
  /** The OCF device type, e.g. `oic.d.washer`. */
  readonly deviceType: string;
  /** Resources worth a push subscription: the ones that change on their own. */
  readonly observeHrefs: readonly string[];
  /**
   * Boards without a `/device/0` collection (TVs, soundbars) are read one
   * resource at a time: these. Absent means the collection.
   */
  readonly readHrefs?: readonly string[];
  /**
   * Capability values for what the resources report. A capability is left
   * out when its resource is absent, so a partial read never blanks a value,
   * and a capability the appliance never reports can be removed.
   */
  map(resources: Resources, language: string): Values;
  /** The catalog in `courses.ts` that names this appliance's courses, where it has one. */
  courseCatalog?(resources: Resources): string | undefined;
  /**
   * Capabilities that are buttons, with no value of their own to report,
   * and the capability each one comes and goes with.
   */
  readonly buttons?: Readonly<Record<string, string>>;
  /**
   * Capabilities that only show a value, and the picker that shows and sets
   * the same. Where the appliance has the picker, the plain one goes.
   */
  readonly pickers?: Readonly<Record<string, string>>;
}

/**
 * Which declared capabilities to add and to remove for what the appliance
 * reports. One it reports is added when the device lacks it. On `prune`,
 * the first full read, the ones it does not report are removed. A button
 * counts as reported when the capability it belongs to is. A capability
 * whose picker is reported is removed whenever the device has it, and comes
 * back when the picker's value goes.
 */
export function capabilityChanges(
  declared: readonly string[],
  has: (capability: string) => boolean,
  values: Values,
  buttons: Readonly<Record<string, string>> = {},
  prune = false,
  pickers: Readonly<Record<string, string>> = {},
): { add: string[]; remove: string[] } {
  const replaced = (capability: string) => (pickers[capability] ?? '') in values;
  const reported = (capability: string) => (buttons[capability] ?? capability) in values && !replaced(capability);
  return {
    add: declared.filter((capability) => reported(capability) && !has(capability)),
    remove: declared.filter((capability) => has(capability) && (replaced(capability) || (prune && !reported(capability)))),
  };
}

export const SAMSUNG = 'x.com.samsung.da.';

export function rep(resources: Resources, href: string): Record<string, unknown> | undefined {
  const value = resources[href];
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

export function field(resources: Resources, href: string, name: string): unknown {
  return rep(resources, href)?.[name];
}

export function text(resources: Resources, href: string, name: string): string | undefined {
  const value = field(resources, href, name);
  return typeof value === 'string' ? value : undefined;
}

export function number(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function bool(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return undefined;
  const lower = value.toLowerCase();
  if (lower === 'true' || lower === 'on') return true;
  if (lower === 'false' || lower === 'off') return false;
  return undefined;
}

/** `01:32:00` in minutes, rounded up. */
export function minutes(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(value);
  if (!match) return undefined;
  return Math.ceil((Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0)) / 60);
}

/** Celsius from a value in `unit` (`C` or `F`); other units are left alone. */
export function celsius(value: number, unit: unknown): number {
  if (typeof unit === 'string' && unit.toUpperCase().startsWith('F')) {
    return Math.round(((value - 32) * 5) / 9 * 10) / 10;
  }
  return value;
}

export const HREF_POWER = '/power/vs/0';
export const HREF_KIDS_LOCK = '/kidslock/vs/0';
export const HREF_REMOTE_CONTROL = '/remotectrl/vs/0';
export const HREF_ENERGY = '/energy/consumption/vs/0';
export const HREF_WATER = '/water/consumption/vs/0';
export const HREF_INFORMATION = '/information/vs/0';

/** Whether the appliance reports remote control (Smart Control) as on. */
export function remoteControlEnabled(resources: Resources): boolean {
  return bool(field(resources, HREF_REMOTE_CONTROL, `${SAMSUNG}remoteControlEnabled`)) === true;
}

/** `onoff` from `/power/vs/0`. */
export function mapPower(resources: Resources, out: Values): void {
  const power = text(resources, HREF_POWER, `${SAMSUNG}power`);
  if (power !== undefined) out.onoff = power === 'On';
}

/**
 * The lifetime energy counter in kWh. Zero or less reads as unknown: some
 * boards report 0 for a while after a reconnect, which would look like a
 * meter reset.
 */
export function mapEnergy(resources: Resources, out: Values): void {
  const energy = rep(resources, HREF_ENERGY);
  if (!energy) return;
  const value = number(energy[`${SAMSUNG}cumulativePower`]);
  if (value === undefined || value <= 0) return;
  const unit = String(energy[`${SAMSUNG}cumulativeUnit`] ?? 'Wh');
  out.meter_power = unit.toLowerCase() === 'kwh' ? value : Math.round(value) / 1000;

  // A negative instantaneous power means the board does not measure it.
  const instant = number(energy[`${SAMSUNG}instantaneousPower`]);
  if (instant !== undefined && instant >= 0) out.measure_power = instant;
}

/** The lifetime water counter in m³ (reported in mL). */
export function mapWater(resources: Resources, out: Values): void {
  const millilitres = number(field(resources, HREF_WATER, `${SAMSUNG}cumulativeWater`));
  if (millilitres !== undefined && millilitres > 0) out.meter_water = Math.round(millilitres / 1000) / 1000;
}

/** `child_lock` from `/kidslock/vs/0`. `Ready` is the unlocked state. */
export function mapChildLock(resources: Resources, out: Values): void {
  const kidsLock = text(resources, HREF_KIDS_LOCK, `${SAMSUNG}kidsLock`);
  if (kidsLock !== undefined) out.child_lock = kidsLock !== 'Ready';
}

export function mapRemoteControl(resources: Resources, out: Values): void {
  if (rep(resources, HREF_REMOTE_CONTROL)) out.remote_control = remoteControlEnabled(resources);
}

/** The consumer model in `/information/vs/0`'s description, e.g. `DW8700B`. */
export function consumerModel(resources: Resources): string | undefined {
  const description = text(resources, HREF_INFORMATION, `${SAMSUNG}description`) ?? '';
  return /_([A-Z0-9]+)\/D[CD]\d/.exec(description)?.[1];
}
