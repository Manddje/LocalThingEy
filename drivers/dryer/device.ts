import { DRYER } from '../../lib/devices/dryer';
import { CycleDevice } from '../../lib/homey/cycle-device';

module.exports = class DryerDevice extends CycleDevice {
  protected readonly type = DRYER;
};
