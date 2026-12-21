import assert from 'node:assert/strict';
import { Socket } from 'node:dgram';
import { test } from 'node:test';

import {
  HREF_TV_DEVICE_INFO,
  HREF_TV_INPUT,
  SAMSUNG_TV,
  SOUNDBAR,
  mapSoundbar,
  mapTv,
  normalizeMac,
  playbackCommand,
  soundbarCommand,
  soundbarInputs,
  tvChoices,
  tvMacs,
  tvModeCommand,
  volumeCommand,
} from '../lib/devices/av';
import { magicPacket, wake } from '../lib/appliance/wol';
import { capabilityChanges } from '../lib/devices/common';
import { localthings, patch } from './fixtures';

/** Only the hrefs the type reads, as the connection would see them. */
function read(name: string, hrefs: readonly string[] = []) {
  const all = localthings(name);
  return Object.fromEntries(Object.entries(all).filter(([href]) => hrefs.includes(href)));
}

test('maps a TV that is on', () => {
  const resources = read('tv_ue50tu7172_device', SAMSUNG_TV.readHrefs);
  const values = mapTv(resources);
  assert.equal(values.onoff, true);
  assert.equal(values.volume_set, 0.1);
  assert.equal(values.volume_mute, false);
  assert.equal(values.media_input, 'dtv');
  assert.deepEqual(tvChoices(resources, HREF_TV_INPUT), [
    { id: 'dtv', title: 'TV' },
    { id: 'HDMI1', title: 'HDMI 1' },
    { id: 'HDMI2', title: 'HW-S61B' },
  ]);
  assert.ok(typeof values.picture_mode === 'string');
  assert.ok(typeof values.sound_mode === 'string');
});

test('a TV in network standby reads as off', () => {
  const values = mapTv(read('tv_kq77sc95a_device', SAMSUNG_TV.readHrefs));
  assert.equal(values.onoff, false);
  assert.equal(values.volume_mute, true);
});

test('every TV fixture maps without inventing values', () => {
  for (const name of ['tv_kq77sc95a_device', 'tv_qn50ls03a_frame_device', 'tv_qn90a_device', 'tv_ue50tu7172_device']) {
    const resources = read(name, SAMSUNG_TV.readHrefs);
    const values = mapTv(resources);
    assert.equal(typeof values.onoff, 'boolean', name);
    for (const capability of ['media_input', 'sound_mode', 'picture_mode'] as const) {
      if (values[capability] === undefined) continue;
      const href = { media_input: HREF_TV_INPUT, sound_mode: '/sec/tv/mode/sound', picture_mode: '/sec/tv/mode/picture' }[capability];
      assert.ok(tvChoices(resources, href).some((choice) => choice.id === values[capability]), `${name} ${capability}`);
    }
  }
});

test('tells two inputs with the same name apart by id', () => {
  const resources = {
    [HREF_TV_INPUT]: {
      if: ['oic.if.a'],
      'x.com.samsung.tv.supportedModes': [
        { 'x.com.samsung.tv.name': 'PC', 'x.com.samsung.tv.id': 'HDMI1' },
        { 'x.com.samsung.tv.name': 'PC', 'x.com.samsung.tv.id': 'USB-C' },
      ],
    },
  };
  assert.deepEqual(tvChoices(resources, HREF_TV_INPUT).map((choice) => choice.title), ['PC (HDMI1)', 'PC (USB-C)']);
});

test('TV writes go to the right resource, and only listed choices', () => {
  const resources = read('tv_ue50tu7172_device', SAMSUNG_TV.readHrefs);
  assert.deepEqual(tvModeCommand(resources, 'media_input', 'HDMI1'), {
    href: HREF_TV_INPUT,
    body: { 'x.com.samsung.tv.currentMode': 'HDMI1' },
  });
  assert.equal(tvModeCommand(resources, 'media_input', 'HDMI9'), undefined);
  const readOnly = patch(resources, HREF_TV_INPUT, { if: ['oic.if.baseline'] });
  assert.equal(tvModeCommand(readOnly, 'media_input', 'HDMI1'), undefined);
  assert.deepEqual(volumeCommand('/sec/tv/audio', 0.255), { href: '/sec/tv/audio', body: { volume: 26 } });
});

test('learns the TV MACs, wired first, and builds the magic packet', () => {
  const resources = {
    [HREF_TV_DEVICE_INFO]: {
      'x.com.samsung.tv.wifimac': 'AA-BB-CC-DD-EE-01',
      'x.com.samsung.tv.ethmac': '00:00:00:00:00:00',
    },
  };
  assert.deepEqual(tvMacs(resources), ['aa:bb:cc:dd:ee:01']);
  assert.deepEqual(
    tvMacs(patch(resources, HREF_TV_DEVICE_INFO, { 'x.com.samsung.tv.ethmac': 'aabbccddee02' })),
    ['aa:bb:cc:dd:ee:02', 'aa:bb:cc:dd:ee:01'],
  );
  assert.equal(normalizeMac('**REDACTED**'), undefined);
  const packet = magicPacket('aa:bb:cc:dd:ee:01');
  assert.equal(packet.length, 102);
  assert.equal(packet.subarray(0, 6).toString('hex'), 'ffffffffffff');
  assert.equal(packet.subarray(96).toString('hex'), 'aabbccddee01');
});

test('maps soundbars of both media layouts', () => {
  const s61b = mapSoundbar(read('soundbar_s61b_device', SOUNDBAR.readHrefs));
  assert.deepEqual(s61b, {
    onoff: true,
    volume_set: 0.11,
    volume_mute: false,
    media_input: 'optical',
    sound_mode: 'standard',
    speaker_playing: false,
  });

  // Network layout; the bar keeps the last stream's status on a wired input.
  const q700c = mapSoundbar(read('soundbar_q700c_device', SOUNDBAR.readHrefs));
  assert.equal(q700c.onoff, false);
  assert.equal(q700c.media_input, 'optical');
  assert.equal(q700c.speaker_playing, false);

  // Streaming, with the source empty while it plays.
  const q935 = mapSoundbar(read('soundbar_q935gf_device', SOUNDBAR.readHrefs));
  assert.equal(q935.media_input, undefined);
  assert.equal(q935.speaker_playing, true);
  assert.equal(q935.sound_mode, 'surround');
});

test('soundbar commands follow what the bar advertises', () => {
  const resources = read('soundbar_q700c_device', SOUNDBAR.readHrefs);
  assert.deepEqual(soundbarInputs(resources).map((choice) => choice.title), ['Optical', 'HDMI 1', 'Bluetooth', 'Wi-Fi']);
  assert.deepEqual(soundbarCommand(resources, 'media_input', 'bt'), {
    href: '/sec/networkaudio/mode',
    body: { mode: 'bt' },
  });
  assert.equal(soundbarCommand(resources, 'media_input', 'usb'), undefined);
  assert.deepEqual(playbackCommand(resources, 'pause'), {
    href: '/sec/networkaudio/av/mediaPlayback',
    body: { modes: ['pause'] },
  });
  assert.deepEqual(playbackCommand(read('soundbar_s61b_device', SOUNDBAR.readHrefs), 'next'), {
    href: '/capability/mediaTrackControl/main/0',
    body: { modes: ['next'] },
  });
});

test('the track buttons stay with a bar that plays, and return to one that lost them', () => {
  const declared = ['onoff', 'speaker_playing', 'speaker_next', 'speaker_prev', 'sound_mode', 'media_input'];
  const values = mapSoundbar(read('soundbar_s61b_device', SOUNDBAR.readHrefs));
  assert.ok('speaker_playing' in values);
  const changes = (has: string[], prune: boolean, reported = values) =>
    capabilityChanges(declared, (capability) => has.includes(capability), reported, SOUNDBAR.buttons, prune);

  const dropped = changes(declared, true).remove;
  assert.equal(dropped.includes('speaker_next') || dropped.includes('speaker_prev'), false);
  assert.deepEqual(dropped, declared.filter((capability) => !(capability in values) && !capability.startsWith('speaker_')));
  // An earlier version removed them at the first full read.
  assert.deepEqual(changes(['onoff', 'speaker_playing'], false).add.filter((c) => c.startsWith('speaker_')), [
    'speaker_next',
    'speaker_prev',
  ]);
  // A bar without playback has no buttons either, and nothing goes outside the first full read.
  assert.deepEqual(changes(declared, true, { onoff: true }).remove, declared.slice(1));
  assert.deepEqual(changes(declared, false, { onoff: true }).remove, []);
});

test('a wake that cannot open its socket sends nothing and does not throw', async () => {
  const bind = Socket.prototype.bind;
  Socket.prototype.bind = function (this: Socket) {
    setImmediate(() => this.emit('error', new Error('bind EMFILE')));
    return this;
  } as typeof bind;
  try {
    assert.equal(await wake(['aa:bb:cc:dd:ee:ff'], ['127.0.0.1']), 0);
  } finally {
    Socket.prototype.bind = bind;
  }
});
