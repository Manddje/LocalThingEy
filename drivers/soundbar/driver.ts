import { SOUNDBAR } from '../../lib/devices/av';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';

module.exports = class SoundbarDriver extends ApplianceDriver {
  protected readonly type = SOUNDBAR;
};
