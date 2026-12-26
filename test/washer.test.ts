import assert from 'node:assert/strict';
import { test } from 'node:test';

import { capabilityChanges, minutes, remoteControlEnabled } from '../lib/devices/common';
import { mergeRep } from '../lib/appliance/connection';
import { courseChoices, courseCode, courseCodes, courseCommand, cycleActive, stateCommand } from '../lib/devices/cycle';
import { DISHWASHER } from '../lib/devices/dishwasher';
import { DRYER } from '../lib/devices/dryer';
import { DIAL_PICKERS, WASHER, WashDial, dialChoices, dialCommand, mapWasher } from '../lib/devices/washer';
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
    program_select: '1C',
    onoff: true,
    meter_power: 87.5,
    meter_water: 13.32,
    child_lock: false,
    remote_control: false,
    water_temperature: '40 °C',
    spin_level: '1400',
    rinse_cycles: 2,
    water_temperature_select: '40',
    spin_level_select: '1400',
    rinse_cycles_select: '2',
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

test('lists the programs the machine has, from its own list or its option table', () => {
  // The WW90CGC leaves editCourseList empty: the codes come from supportedOptions.
  const mine = own('washer-ww90cgc');
  assert.deepEqual(courseCodes(mine), ['1C', '1B', '25', '20', '08', '74', '87', '06', '7F', '65', '8F', '96', '34', 'A0']);
  const choices = courseChoices(mine, WASHER.courseCatalog?.(mine), 'nl');
  assert.deepEqual(choices[0], { id: '1C', name: 'Eco 40-60' });
  assert.deepEqual(choices.at(-1), { id: 'A0', name: "15' Snelle was" });
  // Without a catalog the code is the name.
  assert.deepEqual(courseChoices(mine, undefined, 'nl')[0], { id: '1C', name: '1C' });

  // The appliance's own list wins where it has one.
  const listed = patch(mine, '/wm/editcourse/vs/0', { 'x.com.samsung.da.editCourseList': 'EditCourseList_1c1BZZ1B' });
  assert.deepEqual(courseCodes(listed), ['1C', '1B']);

  // Every laundry dump gives a list that holds the selected program.
  for (const [name, type] of [
    ['washer_device', WASHER],
    ['washer_flexwash_device', WASHER],
    ['washer_dryer_awm_m64_device', WASHER],
    ['dryer_device', DRYER],
    ['dryer_dv6800n_device', DRYER],
    ['dishwasher_device', DISHWASHER],
    ['dishwasher_dw80r9950_device', DISHWASHER],
  ] as const) {
    const resources = localthings(name);
    const codes = courseCodes(resources);
    assert.ok(codes.length > 1, name);
    assert.ok(codes.includes(courseCode(resources)!), name);
    assert.equal(typeof type.courseCatalog?.(resources), 'string', name);
  }

  // A table that does not split into courses gives none, not a guess.
  assert.deepEqual(courseCodes(patch(mine, '/course/vs/0', { 'x.com.samsung.da.supportedOptions': ['3ZZ'] })), []);
  assert.deepEqual(courseCodes({}), []);
});

test('selecting a program writes one token, and only for a listed program', () => {
  const mine = own('washer-ww90cgc');
  const command = courseCommand(mine, '1b');
  assert.deepEqual(command, { href: '/course/vs/0', body: { 'x.com.samsung.da.options': ['Course_1B'] } });
  assert.equal(courseCommand(mine, 'FF'), undefined);
  assert.equal(courseCommand({}, '1B'), undefined);

  // The write replaces the old token and keeps the rest of the options.
  const before = (mine['/course/vs/0'] as Record<string, string[]>)['x.com.samsung.da.options'];
  const after = { ...mine, '/course/vs/0': mergeRep(mine['/course/vs/0'] as Record<string, unknown>, command!.body) };
  const options = (after['/course/vs/0'] as Record<string, string[]>)['x.com.samsung.da.options'];
  assert.equal(options.length, before.length);
  assert.equal(options.filter((token) => token.startsWith('Course_')).join(), 'Course_1B');
  assert.equal(mapWasher(after, 'nl').program, 'Katoen');
});

test('offers the water temperatures the selected program takes', () => {
  const mine = own('washer-ww90cgc');
  const withCourse = (code: string) => {
    const options = (mine['/course/vs/0'] as Record<string, string[]>)['x.com.samsung.da.options'];
    return patch(mine, '/course/vs/0', {
      'x.com.samsung.da.options': options.map((token) => (token.startsWith('Course_') ? `Course_${code}` : token)),
    });
  };
  const ids = (resources: typeof mine, dial: 'temperature' | 'spin' | 'rinses' = 'temperature') =>
    dialChoices(resources, dial).map((choice) => choice.id);

  // Eco 40-60 fixes its temperature; cotton takes cold to 90.
  assert.deepEqual(dialChoices(mine, 'temperature', 'nl'), [{ id: '40', name: '40 °C' }]);
  assert.deepEqual(ids(withCourse('1B')), ['Cold', '20', '30', '40', '60', '90']);
  assert.deepEqual(dialChoices(withCourse('1B'), 'temperature', 'nl')[0], { id: 'Cold', name: 'Koud' });
  assert.deepEqual(ids(withCourse('06')), ['Cold', '20', '30', '40']);
  // The selected temperature stays in the list where the program would leave it out.
  assert.deepEqual(ids(withCourse('8F')), ['Cold', '40']);
  // A program the table says nothing about, or allows nothing on, gets every temperature.
  assert.equal(ids(withCourse('87')).length, 7);
  assert.equal(ids(patch(withCourse('1B'), '/course/vs/0', { 'x.com.samsung.da.supportedOptions': undefined })).length, 7);
  // A machine without the dial has no choices.
  assert.deepEqual(dialChoices(patch(mine, '/washer/vs/0', { 'x.com.samsung.da.supportedWaterTemperature': undefined }), 'temperature'), []);

  assert.deepEqual(dialCommand(withCourse('1B'), 'temperature', '60'), {
    href: '/washer/vs/0',
    body: { 'x.com.samsung.da.waterTemperature': '60' },
  });
  assert.equal(dialCommand(mine, 'temperature', '60'), undefined); // Eco 40-60
  assert.equal(dialCommand(withCourse('06'), 'temperature', '90'), undefined);
});

test('offers the spin speeds and rinses the selected program takes', () => {
  const mine = own('washer-ww90cgc');
  const on = (code: string, washer: Record<string, unknown> = {}) => {
    const options = (mine['/course/vs/0'] as Record<string, string[]>)['x.com.samsung.da.options'];
    const course = options.map((token) => (token.startsWith('Course_') ? `Course_${code}` : token));
    return patch(patch(mine, '/course/vs/0', { 'x.com.samsung.da.options': course }), '/washer/vs/0', washer);
  };
  const ids = (resources: typeof mine, dial: 'spin' | 'rinses') => dialChoices(resources, dial).map((choice) => choice.id);

  // Cotton takes every speed; wool stops at 800, and keeps the speed it is set to.
  assert.deepEqual(dialChoices(on('1B'), 'spin', 'nl').map((choice) => choice.name), [
    'Spoelstop', 'Niet centrifugeren', '400 tpm', '800 tpm', '1000 tpm', '1200 tpm', '1400 tpm',
  ]);
  assert.deepEqual(ids(on('7F', { 'x.com.samsung.da.spinLevel': '800' }), 'spin'), ['RinseHold', 'NoSpin', '400', '800']);
  assert.deepEqual(ids(on('7F'), 'spin'), ['RinseHold', 'NoSpin', '400', '800', '1400']);
  assert.deepEqual(ids(on('1B'), 'rinses'), ['0', '1', '2', '3', '4', '5']);
  assert.deepEqual(ids(on('06'), 'rinses'), ['0', '1', '2', '3']);

  // Drum Clean+ on a Table_02 machine fixes all three.
  const drumClean = patch(localthings('washer_device'), '/course/vs/0', {
    'x.com.samsung.da.options': ['Course_29'],
  });
  for (const dial of ['temperature', 'spin', 'rinses'] as const) assert.equal(dialChoices(drumClean, dial).length, 1, dial);

  // A 95 °C wash rinses at least twice on this board.
  const hot = on('1B', { 'x.com.samsung.da.waterTemperature': '95', 'x.com.samsung.da.rinseCycles': '3' });
  assert.deepEqual(ids(hot, 'rinses'), ['2', '3', '4', '5']);

  assert.deepEqual(dialCommand(on('1B'), 'spin', '800'), { href: '/washer/vs/0', body: { 'x.com.samsung.da.spinLevel': '800' } });
  assert.deepEqual(dialCommand(on('1B'), 'rinses', '3'), { href: '/washer/vs/0', body: { 'x.com.samsung.da.rinseCycles': '3' } });
  assert.equal(dialCommand(on('7F', { 'x.com.samsung.da.spinLevel': '800' }), 'spin', '1200'), undefined);
  assert.equal(dialCommand(on('06'), 'rinses', '5'), undefined);
});

test('the program picker holds the selected program, on machines that list their programs', () => {
  const mine = own('washer-ww90cgc');
  assert.equal(mapWasher(mine).program_select, '1C');
  assert.equal(mapWasher(mine, 'nl').program, 'Eco 40-60');
  // No list, no picker: the capability is then removed.
  const unlisted = patch(mine, '/course/vs/0', { 'x.com.samsung.da.supportedOptions': undefined });
  assert.equal('program_select' in mapWasher(unlisted), false);
  // A selected program the machine's own list leaves out is still a choice, so the picker can show it.
  const listed = patch(mine, '/wm/editcourse/vs/0', { 'x.com.samsung.da.editCourseList': 'EditCourseList_1B25' });
  assert.deepEqual(courseChoices(listed, WASHER.courseCatalog?.(listed), 'nl').map((choice) => choice.id), ['1B', '25', '1C']);
  assert.equal(courseCommand(listed, '1C'), undefined);
});

test('the dial pickers hold the current values, for the dials the machine lists', () => {
  const mine = own('washer-ww90cgc');
  const values = mapWasher(mine);
  assert.equal(values.water_temperature_select, '40');
  assert.equal(values.spin_level_select, '1400');
  assert.equal(values.rinse_cycles_select, '2');
  // Each picker's value is one of its choices, on every program.
  const options = (mine['/course/vs/0'] as Record<string, string[]>)['x.com.samsung.da.options'];
  for (const code of courseCodes(mine)) {
    const on = patch(mine, '/course/vs/0', {
      'x.com.samsung.da.options': options.map((token) => (token.startsWith('Course_') ? `Course_${code}` : token)),
    });
    const mapped = mapWasher(on);
    for (const [dial, picker] of Object.entries(DIAL_PICKERS)) {
      const ids = dialChoices(on, dial as WashDial).map((choice) => choice.id);
      assert.ok(ids.includes(String(mapped[picker])), `${code} ${dial}`);
    }
  }
  // No list of values, or a value the list does not hold: no picker.
  const unlisted = patch(mine, '/washer/vs/0', { 'x.com.samsung.da.supportedSpinLevel': undefined });
  assert.equal('spin_level_select' in mapWasher(unlisted), false);
  assert.equal(mapWasher(unlisted).spin_level, '1400');
  const odd = patch(mine, '/washer/vs/0', { 'x.com.samsung.da.rinseCycles': '9' });
  assert.equal('rinse_cycles_select' in mapWasher(odd), false);
});

test('a value shown gives way to its picker, and comes back without one', () => {
  const declared = ['program', 'program_select', 'water_temperature', 'water_temperature_select', 'spin_level', 'spin_level_select', 'rinse_cycles', 'rinse_cycles_select', 'onoff'];
  const changes = (values: Record<string, unknown>, has: string[], prune = false) =>
    capabilityChanges(declared, (capability) => has.includes(capability), values as never, WASHER.buttons, prune, WASHER.pickers);
  const mine = mapWasher(own('washer-ww90cgc'));

  // The four plain values go, also outside the first full read, and are not added again.
  assert.deepEqual(changes(mine, declared), { add: [], remove: ['program', 'water_temperature', 'spin_level', 'rinse_cycles'] });
  assert.deepEqual(changes(mine, ['program_select', 'onoff']), {
    add: ['water_temperature_select', 'spin_level_select', 'rinse_cycles_select'],
    remove: [],
  });

  // A machine on the 8888 bridge has no pickers: it keeps the values and loses the pickers at the first full read.
  const bridge = Object.fromEntries(Object.entries(mine).filter(([capability]) => !capability.endsWith('_select')));
  assert.deepEqual(changes(bridge, declared, true), {
    add: [],
    remove: ['program_select', 'water_temperature_select', 'spin_level_select', 'rinse_cycles_select'],
  });
  assert.deepEqual(changes(bridge, ['onoff']).add, ['program', 'water_temperature', 'spin_level', 'rinse_cycles']);

  assert.deepEqual(DRYER.pickers, { program: 'program_select' });
  assert.deepEqual(DISHWASHER.pickers, { program: 'program_select' });
});
