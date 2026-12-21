import { AIRCON, AcMode } from '../../lib/devices/aircon';
import type { AirconDevice } from '../../lib/homey/aircon-device';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';

type Args = { device: AirconDevice };

module.exports = class AirConditionerDriver extends ApplianceDriver {
  protected readonly type = AIRCON;

  override async onInit(): Promise<void> {
    const { flow } = this.homey;
    flow
      .getActionCard('ac_set_mode')
      .registerRunListener(async ({ device, mode }: Args & { mode: AcMode }) => {
        await device.setMode(mode);
        await device.setCapabilityValue('ac_mode', mode).catch(device.error);
      });
    flow
      .getConditionCard('ac_mode_is')
      .registerRunListener(({ device, mode }: Args & { mode: AcMode }) => device.getCapabilityValue('ac_mode') === mode);
    const fan = flow.getActionCard('ac_set_fan_speed');
    fan.registerArgumentAutocompleteListener('speed', async (query: string, { device }: Args) =>
      device
        .fanSpeedChoices()
        .filter(({ name }) => name.toLowerCase().includes(query.toLowerCase()))
        .map(({ id, name }) => ({ id, name })),
    );
    fan.registerRunListener(({ device, speed }: Args & { speed: { id: string } }) => device.setFanSpeed(speed.id));
  }
};
