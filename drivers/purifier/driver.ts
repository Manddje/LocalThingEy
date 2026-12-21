import { PURIFIER, PurifierMode } from '../../lib/devices/purifier';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';
import type { PurifierDevice } from '../../lib/homey/purifier-device';

type Args = { device: PurifierDevice; mode: PurifierMode };

module.exports = class AirPurifierDriver extends ApplianceDriver {
  protected readonly type = PURIFIER;

  override async onInit(): Promise<void> {
    const { flow } = this.homey;
    flow.getActionCard('purifier_set_mode').registerRunListener(async ({ device, mode }: Args) => {
      await device.setMode(mode);
      await device.setCapabilityValue('purifier_mode', mode).catch(device.error);
    });
    flow
      .getConditionCard('purifier_mode_is')
      .registerRunListener(({ device, mode }: Args) => device.getCapabilityValue('purifier_mode') === mode);
  }
};
