import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mapPurifier, powerCommand, purifierModeCommand, supportedPurifierModes } from '../lib/devices/purifier';
import { localthings } from './fixtures';

test('maps a purifier with numbered wind codes', () => {
  const resources = localthings('air_purifier_avt_ww_device');
  assert.deepEqual(mapPurifier(resources), {
    onoff: false,
    purifier_mode: 'auto',
    measure_pm10: 10,
    measure_pm25: 9,
    measure_pm1: 6,
    measure_hepa_filter: 70,
    level_hepa_filter: 'ok',
    meter_power: 48.656,
  });
  assert.deepEqual(supportedPurifierModes(resources), ['auto', 'max', 'windfree', 'sleep']);
  assert.deepEqual(purifierModeCommand(resources, 'sleep'), {
    href: '/wind/strength/vs/0',
    body: { 'x.com.samsung.da.modes': '91' },
  });
  assert.equal(purifierModeCommand(resources, 'low'), undefined);
});

test('maps a purifier with named modes', () => {
  const resources = localthings('air_purifier_tp1x_da_ac_air_device');
  assert.equal(mapPurifier(resources).purifier_mode, 'auto'); // Smart
  assert.deepEqual(purifierModeCommand(resources, 'windfree'), {
    href: '/mode/vs/0',
    body: { 'x.com.samsung.da.modes': ['WindFree'] },
  });
});

test('a purifier that reports only a clean level has no particle readings', () => {
  const values = mapPurifier(localthings('air_purifier_avt_ww_touchotn_device'));
  assert.equal('measure_pm25' in values, false);
  assert.equal(values.purifier_mode, 'sleep');
});

test('an older purifier without fan modes still reports power and particles', () => {
  const resources = localthings('air_purifier_device');
  assert.deepEqual(mapPurifier(resources), { onoff: false, measure_pm10: 11, measure_pm25: 9, measure_pm1: 5 });
  assert.deepEqual(powerCommand(resources, true), {
    href: '/power/vs/0',
    body: { 'x.com.samsung.da.power': 'On' },
  });
});
