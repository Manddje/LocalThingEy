import { PURIFIER } from '../../lib/devices/purifier';
import { PurifierDevice } from '../../lib/homey/purifier-device';

module.exports = class AirPurifierDevice extends PurifierDevice {
  protected readonly type = PURIFIER;
};
