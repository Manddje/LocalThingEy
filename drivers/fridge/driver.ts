import { FRIDGE, Zone } from '../../lib/devices/fridge';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';
import type { FridgeDevice } from '../../lib/homey/fridge-device';

type Args = { device: FridgeDevice; zone: Zone };

module.exports = class FridgeDriver extends ApplianceDriver {
  protected readonly type = FRIDGE;

  override async onInit(): Promise<void> {
    const { flow } = this.homey;
    flow
      .getActionCard('fridge_set_temperature')
      .registerRunListener(({ device, zone, temperature }: Args & { temperature: number }) =>
        device.setTargetFromFlow(zone, temperature),
      );
    flow
      .getActionCard('fridge_rapid')
      .registerRunListener(({ device, zone, state }: Args & { state: 'on' | 'off' }) =>
        device.setRapidFromFlow(zone, state === 'on'),
      );
    flow.getConditionCard('fridge_door_open').registerRunListener(({ device, zone }: Args) => device.doorOpen(zone));
  }
};
