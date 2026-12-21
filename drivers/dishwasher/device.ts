import { DISHWASHER } from '../../lib/devices/dishwasher';
import { CycleDevice } from '../../lib/homey/cycle-device';

module.exports = class DishwasherDevice extends CycleDevice {
  protected readonly type = DISHWASHER;
};
