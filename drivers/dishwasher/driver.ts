import { DISHWASHER } from '../../lib/devices/dishwasher';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';

module.exports = class DishwasherDriver extends ApplianceDriver {
  protected readonly type = DISHWASHER;
};
