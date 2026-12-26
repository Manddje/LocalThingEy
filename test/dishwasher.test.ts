import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cycleActive } from '../lib/devices/cycle';
import { mapDishwasher } from '../lib/devices/dishwasher';
import { localthings } from './fixtures';

test('maps a dishwasher at the end of its program', () => {
  const values = mapDishwasher(localthings('dishwasher_device'), 'en');
  assert.deepEqual(values, {
    operational_state: 'running',
    job_state: 'finish',
    remaining_time: 1,
    progress: 100,
    program: 'AI Wash',
    program_select: '0E',
    onoff: true,
    meter_power: 112.3,
    meter_water: 1.445,
    child_lock: false,
    remote_control: false,
  });
  // Still running, but done: the finished trigger has fired.
  assert.equal(cycleActive(values), false);
});

test('the DW8700B names its own courses', () => {
  // 8A is Eco on the DW8700B and another course on other models.
  assert.equal(mapDishwasher(localthings('dishwasher_dw60bg750_device'), 'en').program, 'Eco');
});

test('other models use the shared catalog', () => {
  assert.equal(mapDishwasher(localthings('dishwasher_dw80r9950_device'), 'en').program, 'Heavy');
});
