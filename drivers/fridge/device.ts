import { FRIDGE } from '../../lib/devices/fridge';
import { FridgeDevice } from '../../lib/homey/fridge-device';

module.exports = class RefrigeratorDevice extends FridgeDevice {
  protected readonly type = FRIDGE;
};
