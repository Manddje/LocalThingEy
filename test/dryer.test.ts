import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cycleActive } from '../lib/devices/cycle';
import { mapDryer } from '../lib/devices/dryer';
import { localthings } from './fixtures';

test('maps an idle DV90BB5245AES1', () => {
  assert.deepEqual(mapDryer(localthings('dryer_device'), 'en'), {
    operational_state: 'stopped',
    job_state: 'none',
    remaining_time: 0,
    progress: 1,
    program: 'Cotton',
    program_select: '16',
    onoff: false,
    meter_power: 677.3,
    child_lock: false,
    remote_control: false,
    dry_level: 'Normal',
    wrinkle_prevent: false,
  });
});

test('maps a running DV90F53AESAC, whose course table is on the washer resource', () => {
  const values = mapDryer(localthings('dryer_dv90f53aesac_device'), 'nl');
  assert.equal(values.operational_state, 'running');
  assert.equal(values.job_state, 'drying');
  assert.equal(values.remaining_time, 29);
  assert.equal(values.program, 'Normaal');
  assert.equal(values.dry_level, 'Normaal');
  assert.equal(cycleActive(values), true);
});

test('names courses from the older Table_00', () => {
  assert.equal(mapDryer(localthings('dryer_dv6800n_device'), 'en').program, 'Cotton');
});

test('a numeric dry level is shown as reported', () => {
  assert.equal(mapDryer(localthings('dryer_dv6800n_device')).dry_level, '2');
});
