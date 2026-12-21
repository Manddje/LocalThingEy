import { AIRCON, AcMode } from '../../lib/devices/aircon';
import type { AirconDevice } from '../../lib/homey/aircon-device';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';

type Args = { device: AirconDevice };

module.exports = class AirConditionerDriver extends ApplianceDriver {
  protected readonly type = AIRCON;

  override async onInit(): Promise<void> {
    const { flow } = this.homey;
    const setMode = flow.getActionCard('ac_set_mode');
    setMode.registerArgumentAutocompleteListener('mode', async (query: string, { device }: Args) =>
      device.modeChoices().filter(({ name }) => name.toLowerCase().includes(query.toLowerCase())),
    );
    // A Flow made when the card had a fixed list stored the mode itself.
    setMode.registerRunListener(async ({ device, mode }: Args & { mode: AcMode | { id: AcMode } }) => {
      const id = typeof mode === 'string' ? mode : mode.id;
      await device.setMode(id);
      await device.setCapabilityValue('ac_mode', id).catch(device.error);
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
