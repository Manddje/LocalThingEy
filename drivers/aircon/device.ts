import { AIRCON } from '../../lib/devices/aircon';
import { AirconDevice } from '../../lib/homey/aircon-device';

module.exports = class AirConditionerDevice extends AirconDevice {
  protected readonly type = AIRCON;
};
