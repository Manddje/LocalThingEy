import { SAMSUNG_TV } from '../../lib/devices/av';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';

module.exports = class TvDriver extends ApplianceDriver {
  protected readonly type = SAMSUNG_TV;
};
