import assert from 'node:assert/strict';
import { test } from 'node:test';

import { minutes, remoteControlEnabled } from '../lib/devices/common';
import { cycleActive, stateCommand } from '../lib/devices/cycle';
import { mapWasher } from '../lib/devices/washer';
import { localthings, own, patch } from './fixtures';

// Read from a WW90CGC04AAEEN (DA_WM_TP1_21_COMMON) in the middle of a cycle.
const dump = own('washer-ww90cgc');
const STATE = '/operational/state/vs/0';

test('maps a running WW90CGC', () => {
  assert.deepEqual(mapWasher(dump, 'nl'), {
    operational_state: 'running',
    job_state: 'wash',
    remaining_time: 92,
    progress: 58,
    program: 'Eco 40-60',
    onoff: true,
    meter_power: 87.5,
    meter_water: 13.32,
    child_lock: false,
    remote_control: false,
    water_temperature: '40 °C',
    spin_level: '1400',
    rinse_cycles: 2,
  });
  assert.equal(remoteControlEnabled(dump), false);
});

test('an idle machine has no time remaining', () => {
  const values = mapWasher(patch(dump, STATE, { 'x.com.samsung.da.state': 'Ready', 'x.com.samsung.da.progress': 'None' }));
  assert.equal(values.operational_state, 'stopped');
  assert.equal(values.remaining_time, 0);
  assert.equal(values.job_state, 'none');
});

test('a missing resource leaves its capabilities out', () => {
  assert.deepEqual(mapWasher({ '/power/vs/0': { 'x.com.samsung.da.power': 'Off' } }), { onoff: false });
});

test('a pause belongs to the cycle, the finished step does not', () => {
  assert.equal(cycleActive(mapWasher(dump)), true);
  assert.equal(cycleActive(mapWasher(patch(dump, STATE, { 'x.com.samsung.da.state': 'Pause' }))), true);
  assert.equal(cycleActive(mapWasher(patch(dump, STATE, { 'x.com.samsung.da.progress': 'Finish' }))), false);
  assert.equal(cycleActive(mapWasher(patch(dump, STATE, { 'x.com.samsung.da.state': 'Ready' }))), false);
});

test('names courses from the table the board reports', () => {
  assert.equal(mapWasher(localthings('washer_device'), 'en').program, 'Eco 40-60'); // Table_02, 1C
  // Table_00 reads A5 differently from Table_02.
  const flexwash = mapWasher(localthings('washer_flexwash_device'), 'en').program;
  assert.notEqual(flexwash, 'A5');
  assert.equal(typeof flexwash, 'string');
});

test('a course table it does not know gives the raw code', () => {
  const resources = patch(dump, '/st/washercourse/vs/0', { 'x.com.samsung.da.st.courseTable': 'Table_99' });
  assert.equal(mapWasher(resources).program, '1C');
});

test('maps a washer-dryer', () => {
  const values = mapWasher(localthings('washer_dryer_awm_m64_device'), 'en');
  assert.equal(typeof values.operational_state, 'string');
  assert.equal(typeof values.program, 'string');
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
