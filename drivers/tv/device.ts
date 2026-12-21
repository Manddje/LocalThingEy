import { SAMSUNG_TV } from '../../lib/devices/av';
import { TvDevice } from '../../lib/homey/av-device';

module.exports = class SamsungTvDevice extends TvDevice {
  protected readonly type = SAMSUNG_TV;
};
