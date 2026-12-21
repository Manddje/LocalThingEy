import { WASHER } from '../../lib/devices/washer';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';

module.exports = class WasherDriver extends ApplianceDriver {
  protected readonly type = WASHER;
};
