import { DRYER } from '../../lib/devices/dryer';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';

module.exports = class DryerDriver extends ApplianceDriver {
  protected readonly type = DRYER;
};
