import { WASHER } from '../../lib/devices/washer';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';
import type { WasherDevice } from '../../lib/homey/washer-device';

type Args = { device: WasherDevice };

module.exports = class WasherDriver extends ApplianceDriver {
  protected readonly type = WASHER;

  override async onInit(): Promise<void> {
    const card = this.homey.flow.getActionCard('washer_set_temperature');
    card.registerArgumentAutocompleteListener('temperature', async (query: string, { device }: Args) =>
      device.temperatureChoices().filter(({ name }) => name.toLowerCase().includes(query.toLowerCase())),
    );
    card.registerRunListener(({ device, temperature }: Args & { temperature: { id: string } }) =>
      device.setTemperature(temperature.id),
    );
  }
};
