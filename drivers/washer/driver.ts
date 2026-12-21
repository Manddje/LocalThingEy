import { DEVICE_TYPE } from '../../lib/devices/washer';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';

interface WasherCommands {
  start(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
}

class WasherDriver extends ApplianceDriver {
  protected readonly deviceType = DEVICE_TYPE;

  override async onInit(): Promise<void> {
    const action = (id: string, run: (device: WasherCommands) => Promise<void>) =>
      this.homey.flow.getActionCard(id).registerRunListener(({ device }: { device: WasherCommands }) => run(device));
    action('washer_start', (device) => device.start());
    action('washer_pause', (device) => device.pause());
    action('washer_stop', (device) => device.stop());

    this.homey.flow
      .getConditionCard('washer_child_lock_is_on')
      .registerRunListener(
        ({ device }: { device: { getCapabilityValue(id: string): unknown } }) =>
          device.getCapabilityValue('child_lock') === true,
      );
  }
}

module.exports = WasherDriver;
