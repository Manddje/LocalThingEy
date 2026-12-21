/** The connection's own decisions, with the link to the appliance stubbed out. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { ApplianceConnection, mergeRep } from '../lib/appliance/connection';
import { mapFridge, setpointCommand } from '../lib/devices/fridge';
import { mintSelfSignedCredential } from '../lib/protocol/credentials';
import { localthings } from './fixtures';

interface Internals extends Pick<ApplianceConnection, 'start' | 'stop' | 'retryNow' | 'on'> {
  link: unknown;
  stopped: boolean;
  open(): Promise<void>;
  tick(): Promise<void>;
  serial<T>(task: () => Promise<T>): Promise<T>;
}

const fakeLink = { closed: false, readAll: async () => ({}), write: async () => undefined, close: async () => undefined };

async function connection(): Promise<Internals> {
  return new ApplianceConnection({
    host: '127.0.0.1',
    port: 1,
    mfl: false,
    credential: await mintSelfSignedCredential('00000000-0000-4000-8000-000000000000'),
    deviceId: 'id',
    observeHrefs: [],
  }) as unknown as Internals;
}

test('a retry while connecting does not open a second session', async () => {
  const subject = await connection();
  let opens = 0;
  subject.open = async () => {
    opens += 1;
    await delay(40);
    subject.link = fakeLink;
  };
  subject.start();
  await delay(10);
  subject.retryNow(); // as the TV's wake timers do, while the first attempt runs
  await delay(120);
  await subject.stop();
  assert.equal(opens, 1);
});

test('a poll that waited behind a lost session reconnects instead of reporting success', async () => {
  const subject = await connection();
  const events: string[] = [];
  subject.on('available', () => events.push('available'));
  subject.on('unavailable', () => events.push('unavailable'));
  subject.open = async () => {
    throw new Error('down');
  };
  subject.stopped = false;
  subject.link = fakeLink;
  void subject.serial(async () => {
    await delay(20);
    subject.link = undefined;
  });
  await subject.tick();
  await subject.stop();
  assert.deepEqual(events, ['unavailable']);
});

test('merges a list of items by id and everything else by property', () => {
  const base = { a: 1, list: [1, 2], items: [{ 'x.com.samsung.da.id': '0', v: 1, unit: 'F' }, { 'x.com.samsung.da.id': '1', v: 2 }] };
  assert.deepEqual(mergeRep(base, { a: 2, list: [3], items: [{ 'x.com.samsung.da.id': '1', v: 5 }, { 'x.com.samsung.da.id': '7' }] }), {
    a: 2,
    list: [3],
    items: [{ 'x.com.samsung.da.id': '0', v: 1, unit: 'F' }, { 'x.com.samsung.da.id': '1', v: 5 }, { 'x.com.samsung.da.id': '7' }],
  });
});

test('a fridge setpoint write keeps the unit and the other compartment', () => {
  const us = localthings('refrigerator_tp1x_ref_21k_us_device');
  const command = setpointCommand(us, 'fridge', 2.8)!; // 37 °F
  const href = command.href;
  const after = { ...us, [href]: mergeRep(us[href] as Record<string, unknown>, command.body) };
  const values = mapFridge(after);
  assert.equal(values['target_temperature.fridge'], 2.8);
  assert.equal(values['target_temperature.freezer'], mapFridge(us)['target_temperature.freezer']);
  assert.equal(setpointCommand(after, 'freezer', -18)?.href, href);
});
