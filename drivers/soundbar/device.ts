import { SOUNDBAR } from '../../lib/devices/av';
import { SoundbarDevice } from '../../lib/homey/av-device';

module.exports = class SamsungSoundbarDevice extends SoundbarDevice {
  protected readonly type = SOUNDBAR;
};
