/** The 8888 interface, translated, against LocalThings' captures from real appliances. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { AIRCON, fanCommand, modeCommand, temperatureCommand } from '../lib/devices/aircon';
import { DRYER } from '../lib/devices/dryer';
import { stateCommand } from '../lib/devices/cycle';
import { FRIDGE, setpointCommand } from '../lib/devices/fridge';
import { PURIFIER, purifierModeCommand } from '../lib/devices/purifier';
import { WASHER } from '../lib/devices/washer';
import type { Resources } from '../lib/devices/common';
import { courseTable, tableFor, toResources, toWrite, unwrap, writeTarget } from '../lib/legacy/translate';

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(__dirname, 'fixtures', 'legacy', `${name}.json`), 'utf8'));
}

/** Translated resources from a capture's merged bodies. */
function resources(name: string, type?: string): { bodies: Record<string, unknown>; resources: Resources; type: string } {
  const capture = fixture(name);
  const bodies = (capture.bodies as Record<string, unknown>) ?? unwrap(capture['/devices/0'], capture['/devices/0/information'], capture['/devices/0/configuration']);
  const deviceType = (bodies.type as string) ?? type ?? '';
  const information = bodies.Information as { description?: string } | undefined;
  return {
    bodies,
    type: deviceType,
    resources: { ...toResources(bodies, tableFor(deviceType)), ...courseTable(information?.description) },
  };
}

test('unwraps the aggregate, the list and a single resource', () => {
  const capture = fixture('washer_tp6x_ww6500_8888');
  const one = unwrap(capture['/devices/0']);
  const many = unwrap(capture['/devices']);
  assert.equal(one.type, 'Washer');
  assert.deepEqual(Object.keys(one).sort(), Object.keys(many).sort());
  assert.deepEqual(unwrap(capture['/devices/0/configuration']), { Configuration: { remoteControlEnabled: true } });
});

test('a TP6X washer reads through the washer driver', () => {
  const { resources: washer } = resources('washer_tp6x_ww6500_8888');
  assert.deepEqual(WASHER.map(washer, 'en'), {
    operational_state: 'stopped',
    job_state: 'none',
    remaining_time: 0,
    progress: 1,
    program: 'Cotton',
    // The device leaves the picker out on the bridge, which takes no program on its own.
    program_select: '5B',
    onoff: true,
    child_lock: false,
    remote_control: true,
    water_temperature: '60 °C',
    spin_level: '1400',
    rinse_cycles: 2,
    water_temperature_select: '60',
    spin_level_select: '1400',
    rinse_cycles_select: '2',
  });
});

test('a dryer cooling down reads as running, in its cooling step', () => {
  const values = DRYER.map(resources('dryer_tp6x_dv80m8214aw_cooling_8888').resources, 'en');
  assert.equal(values.operational_state, 'running');
  assert.equal(values.job_state, 'cooling');
  assert.equal(values.remaining_time, 6);
  assert.equal(values.progress, 82);
});

test('fridges, air conditioners and purifiers read through their drivers', () => {
  const fridge = FRIDGE.map(resources('refrigerator_tp6x_ref_16k_8888').resources, 'en');
  assert.equal(fridge['measure_temperature.fridge'], 2.8);
  assert.equal(fridge['target_temperature.freezer'], -17.8);

  const ac = AIRCON.map(resources('airconditioner_tp6x_rac_16k_8888').resources, 'en');
  assert.deepEqual(ac, { onoff: true, ac_mode: 'fan', measure_temperature: 22, target_temperature: 24, ac_fan_speed: '2' });

  const purifier = PURIFIER.map(resources('air_purifier_tp6x_vtl_16k_8888', 'Air_Purifier').resources, 'en');
  assert.deepEqual(purifier, { onoff: true, purifier_mode: 'auto', measure_pm10: 9, measure_pm25: 9 });
});

test('writes go back as the aggregate, with bare names and numbers where the bridge reports them', () => {
  const run = stateCommand('Run');
  assert.deepEqual(toWrite(run.href, run.body, tableFor('Washer')), { Device: { Operation: { state: 'Run' } } });

  const fridge = resources('refrigerator_tp6x_ref_16k_8888');
  const setpoint = setpointCommand(fridge.resources, 'fridge', 3);
  assert.ok(setpoint);
  const body = toWrite(setpoint.href, setpoint.body, tableFor('Refrigerator'));
  assert.deepEqual(body, { Device: { Temperatures: [{ id: '1', desired: 37 }] } });
  assert.deepEqual(writeTarget(setpoint.href, body, 'Refrigerator', tableFor('Refrigerator')), { path: '/devices/0', body });

  const purifier = resources('air_purifier_tp6x_vtl_16k_8888', 'Air_Purifier');
  const mode = purifierModeCommand(purifier.resources, 'high');
  assert.ok(mode);
  assert.deepEqual(toWrite(mode.href, mode.body, tableFor('Air_Purifier')), { Device: { Wind: { speedLevel: 4 } } });

  assert.deepEqual(toWrite('/unknown/vs/0', { 'x.com.samsung.da.x': 1 }, tableFor('Washer')), { Device: {} });
});

test('an air conditioner takes each resource on its own endpoint', () => {
  const ac = resources('airconditioner_tp6x_rac_16k_8888');
  const table = tableFor('Air_Conditioner');
  const target = (write: { href: string; body: Record<string, unknown> } | undefined) => {
    assert.ok(write);
    return writeTarget(write.href, toWrite(write.href, write.body, table), 'Air_Conditioner', table);
  };
  assert.deepEqual(target({ href: '/power/vs/0', body: { 'x.com.samsung.da.power': 'Off' } }), {
    path: '/devices/0',
    body: { Operation: { power: 'Off' } },
  });
  assert.deepEqual(target(modeCommand(ac.resources, 'cool')), { path: '/devices/0/mode', body: { modes: ['Cool'] } });
  assert.deepEqual(target(temperatureCommand(ac.resources, 22)), {
    path: '/devices/0/temperatures/0',
    body: { desired: 22 },
  });
  assert.deepEqual(target(fanCommand(ac.resources, '3')), { path: '/devices/0/wind', body: { speedLevel: 3 } });
});
