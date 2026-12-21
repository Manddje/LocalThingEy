import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Resources } from '../lib/devices/common';
import { parseBatch } from '../lib/protocol';

/** A `/device/0` dump from LocalThings' test fixtures (MIT), as resources by href. */
export function localthings(name: string): Resources {
  const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'localthings', `${name}.json`), 'utf8'));
  return parseBatch(fixture.device0);
}

/** A dump made with `npm run probe -- <ip> --dump`, as resources by href. */
export function own(name: string): Resources {
  return JSON.parse(readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8'));
}

/** `resources` with some fields of one resource replaced. */
export function patch(resources: Resources, href: string, fields: Record<string, unknown>): Resources {
  return { ...resources, [href]: { ...(resources[href] as object), ...fields } };
}
