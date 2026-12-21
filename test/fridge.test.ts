import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mapFridge, rapidCommand, setpointCommand, setpointRange, setpointTarget } from '../lib/devices/fridge';
import { localthings, patch } from './fixtures';

const eu = localthings('refrigerator_tp1x_ref_21k_eu_device');
const us = localthings('refrigerator_tp1x_ref_21k_us_device');

test('maps a fridge-freezer in Celsius', () => {
  assert.deepEqual(mapFridge(eu), {
    'measure_temperature.fridge': 6,
    'target_temperature.fridge': 6,
    'alarm_contact.fridge': false,
    'measure_temperature.freezer': -17,
    'target_temperature.freezer': -17,
    'alarm_contact.freezer': false,
    alarm_contact: false,
    power_cool: false,
    power_freeze: false,
    meter_power: 216.62,
    measure_power: 48,
  });
  assert.deepEqual(setpointRange(eu, 'freezer'), { min: -23, max: -15, step: 1 });
});

test('converts a Fahrenheit fridge to Celsius and back', () => {
  const values = mapFridge(us);
  assert.equal(values['target_temperature.fridge'], 3.9); // 39 °F
  assert.equal(values['measure_temperature.freezer'], -17.8); // 0 °F
  assert.deepEqual(setpointRange(us, 'fridge'), { min: 1.1, max: 6.7, step: 0.5 });
  assert.deepEqual(setpointCommand(us, 'fridge', 3.9), {
    href: '/temperatures/vs/0',
    body: { 'x.com.samsung.da.items': [{ 'x.com.samsung.da.id': '1', 'x.com.samsung.da.desired': '39' }] },
  });
});

test('writes the OCF setpoint where the vendor list is missing', () => {
  const resources = { ...eu };
  delete resources['/temperatures/vs/0'];
  assert.equal(mapFridge(resources)['target_temperature.freezer'], -17);
  assert.deepEqual(setpointCommand(resources, 'freezer', -19), {
    href: '/temperature/desired/freezer/0',
    body: { temperature: -19 },
  });
});

test('an open door shows on its compartment and on the appliance', () => {
  const values = mapFridge(patch(eu, '/door/freezer/0', { openState: 'Open' }));
  assert.equal(values['alarm_contact.freezer'], true);
  assert.equal(values['alarm_contact.fridge'], false);
  assert.equal(values.alarm_contact, true);
});

test('a freezer-only appliance has no fridge capabilities', () => {
  const values = mapFridge(localthings('refrigerator_tp1x_ref_21k_autodoor_device'));
  assert.equal(values['target_temperature.freezer'], -19);
  assert.equal(values['alarm_contact.freezer'], false);
  assert.equal('target_temperature.fridge' in values, false);
  assert.equal('power_cool' in values, false);
});

test('a discrete-setpoint cooler reports no setpoint it cannot write', () => {
  const resources = localthings('refrigerator_definite_cooler_device');
  assert.equal('target_temperature.fridge' in mapFridge(resources), false);
  assert.equal(setpointCommand(resources, 'fridge', 4), undefined);
});

test('a setpoint is whole degrees of the appliance, inside its range', () => {
  assert.deepEqual(setpointTarget(eu, 'fridge', 4.5), { value: 5, celsius: 5, allowed: true, min: 1, max: 7 });
  assert.equal(setpointTarget(eu, 'freezer', 10)?.allowed, false);
  assert.equal(setpointTarget(eu, 'freezer', -23)?.allowed, true);
  // 1.1 °C is the lowest the US model shows, and 34 °F the lowest it takes.
  assert.deepEqual(setpointTarget(us, 'fridge', 1), { value: 34, celsius: 1.1, allowed: true, min: 1.1, max: 6.7 });
  assert.equal(setpointTarget(us, 'fridge', 0)?.allowed, false);
  assert.equal(setpointTarget(localthings('refrigerator_definite_cooler_device'), 'fridge', 4), undefined);
});

test('builds the rapid writes', () => {
  assert.deepEqual(rapidCommand('freezer', true), {
    href: '/refrigeration/vs/0',
    body: { 'x.com.samsung.da.rapidFreezing': 'On' },
  });
});
