import { WASHER } from '../../lib/devices/washer';
import { WasherDevice } from '../../lib/homey/washer-device';

module.exports = class extends WasherDevice {
  protected readonly type = WASHER;
};
