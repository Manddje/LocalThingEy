import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { cycleActive, mapWasher, minutes, remoteControlEnabled, stateCommand } from '../lib/devices/washer';

// Read from a WW90CGC04AAEEN (DA_WM_TP1_21_COMMON) in the middle of a cycle.
const dump = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'washer-ww90cgc.json'), 'utf8'));
const withState = (fields: Record<string, string>) => ({
  ...dump,
  '/operational/state/vs/0': { ...dump['/operational/state/vs/0'], ...fields },
});

test('maps a running WW90CGC', () => {
  assert.deepEqual(mapWasher(dump, 'nl'), {
    operational_state: 'running',
    washer_job_state: 'wash',
    remaining_time: 92,
    progress: 58,
    onoff: true,
    washer_program: 'Eco 40-60',
    water_temperature: '40 °C',
    spin_level: '1400',
    rinse_cycles: 2,
    meter_power: 87.5,
    meter_water: 13.32,
    child_lock: false,
    remote_control: false,
  });
  assert.equal(remoteControlEnabled(dump), false);
});

test('an idle machine has no time remaining', () => {
  const values = mapWasher(withState({ 'x.com.samsung.da.state': 'Ready', 'x.com.samsung.da.progress': 'None' }));
  assert.equal(values.operational_state, 'stopped');
  assert.equal(values.remaining_time, 0);
  assert.equal(values.washer_job_state, 'none');
});

test('a missing resource leaves its capabilities out', () => {
  const values = mapWasher({ '/power/vs/0': { 'x.com.samsung.da.power': 'Off' } });
  assert.deepEqual(values, { onoff: false });
});

test('a pause belongs to the cycle, the finished step does not', () => {
  assert.equal(cycleActive(mapWasher(dump)), true);
  assert.equal(cycleActive(mapWasher(withState({ 'x.com.samsung.da.state': 'Pause' }))), true);
  assert.equal(cycleActive(mapWasher(withState({ 'x.com.samsung.da.progress': 'Finish' }))), false);
  assert.equal(cycleActive(mapWasher(withState({ 'x.com.samsung.da.state': 'Ready' }))), false);
});

test('parses durations', () => {
  assert.equal(minutes('01:32:00'), 92);
  assert.equal(minutes('00:00:29'), 1);
  assert.equal(minutes('nonsense'), undefined);
});

test('builds the state write', () => {
  assert.deepEqual(stateCommand('Pause'), {
    href: '/operational/state/vs/0',
    body: { 'x.com.samsung.da.state': 'Pause' },
  });
});
