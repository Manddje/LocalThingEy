import { WASHER } from '../../lib/devices/washer';
import { CycleDevice } from '../../lib/homey/cycle-device';

module.exports = class WasherDevice extends CycleDevice {
  protected readonly type = WASHER;
};
