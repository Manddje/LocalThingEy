/** Checks across drivers that compose cannot express. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(__dirname, '..');

test('every driver uses the same pair view', () => {
  const drivers = readdirSync(join(root, 'drivers'));
  const reference = readFileSync(join(root, 'drivers', 'washer', 'pair', 'start.html'), 'utf8');
  for (const driver of drivers) {
    const view = readFileSync(join(root, 'drivers', driver, 'pair', 'start.html'), 'utf8');
    assert.equal(view, reference, `drivers/${driver}/pair/start.html differs from the washer's`);
  }
});
