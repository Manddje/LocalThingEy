import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  fanCommand,
  fanSpeeds,
  mapAircon,
  modeCommand,
  powerCommand,
  setpointRange,
  supportedModes,
  temperatureCommand,
} from '../lib/devices/aircon';
import { localthings } from './fixtures';

const vendor = localthings('airconditioner_tp1x_rac_device');
const ocf = localthings('airconditioner_tp1x_rac_01001_device');

test('maps a unit that keeps its temperatures in the vendor list', () => {
  assert.deepEqual(mapAircon(vendor), {
    onoff: true,
    ac_mode: 'cool',
    measure_temperature: 26,
    target_temperature: 22,
    ac_fan_speed: '1',
    meter_power: 160.922,
  });
  assert.deepEqual(setpointRange(vendor), { min: 16, max: 30, step: 1 });
  assert.deepEqual(temperatureCommand(vendor, 23), {
    href: '/temperatures/vs/0',
    body: { 'x.com.samsung.da.items': [{ 'x.com.samsung.da.id': '0', 'x.com.samsung.da.desired': '23' }] },
  });
});

test('writes the OCF setpoint on a unit that has the OCF pair', () => {
  const values = mapAircon(ocf);
  assert.equal(values.measure_temperature, 28);
  assert.equal(values.measure_humidity, 42);
  assert.deepEqual(temperatureCommand(ocf, 24), { href: '/temperature/desired/0', body: { temperature: 24 } });
});

test('a Fahrenheit unit is shown and set in Celsius', () => {
  const heatpump = localthings('airconditioner_lnx_rac_heatpump_device');
  assert.equal(mapAircon(heatpump).target_temperature, 21.1); // 70 °F
  assert.deepEqual(temperatureCommand(heatpump, 21), { href: '/temperature/desired/0', body: { temperature: 70 } });
});

test('a system unit writes its flat indoor resource', () => {
  const system = localthings('airconditioner_aim_h04n_system_ac_device');
  assert.equal(mapAircon(system).measure_temperature, 20.7);
  assert.deepEqual(temperatureCommand(system, 24), {
    href: '/temperatures/indoor/vs/0',
    body: { 'x.com.samsung.da.desired': '24' },
  });
});

test('numbers the fan levels and writes the unit’s own code', () => {
  assert.deepEqual(
    fanSpeeds(ocf).map(({ id, name }) => `${id}=${name}`),
    ['auto=Auto', '1=1', '2=2', '3=3', '4=4', '5=MAX'],
  );
  assert.equal(mapAircon(ocf).ac_fan_speed, '2');
  const code = fanSpeeds(ocf).find((speed) => speed.id === '5')?.code;
  assert.deepEqual(fanCommand(ocf, '5'), { href: '/wind/strength/vs/0', body: { 'x.com.samsung.da.modes': code } });
  assert.equal(fanCommand(ocf, '6'), undefined);
});

test('writes the unit’s own code for a mode', () => {
  assert.deepEqual(supportedModes(ocf), ['auto', 'cool', 'dry', 'fan']);
  assert.deepEqual(modeCommand(ocf, 'fan'), { href: '/mode/vs/0', body: { 'x.com.samsung.da.modes': ['Wind'] } });
  // This unit has no plain Auto; its AI comfort mode stands in for it.
  assert.deepEqual(modeCommand(ocf, 'auto'), { href: '/mode/vs/0', body: { 'x.com.samsung.da.modes': ['AIComfort'] } });
  assert.deepEqual(modeCommand(vendor, 'auto'), { href: '/mode/vs/0', body: { 'x.com.samsung.da.modes': ['Auto'] } });
  assert.equal(modeCommand(ocf, 'heat'), undefined);
});

test('a ventilator keeps its own fan mode', () => {
  const ventilator = localthings('airconditioner_aca_kr_tp2_21_an9000_device');
  assert.equal(mapAircon(ventilator).ac_mode, 'fan');
  assert.deepEqual(modeCommand(ventilator, 'fan'), {
    href: '/mode/vs/0',
    body: { 'x.com.samsung.da.modes': ['SmartVentilation'] },
  });
});

test('builds the power write', () => {
  assert.deepEqual(powerCommand(false), { href: '/power/vs/0', body: { 'x.com.samsung.da.power': 'Off' } });
});
