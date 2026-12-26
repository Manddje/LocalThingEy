import { WASHER, WashDial } from '../../lib/devices/washer';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';
import type { WasherDevice } from '../../lib/homey/washer-device';

type Args = { device: WasherDevice };

/** Each dial's Flow card and the name of its argument. */
const CARDS: [card: string, argument: string, dial: WashDial][] = [
  ['washer_set_temperature', 'temperature', 'temperature'],
  ['washer_set_spin', 'spin', 'spin'],
  ['washer_set_rinses', 'rinses', 'rinses'],
];

module.exports = class WasherDriver extends ApplianceDriver {
  protected readonly type = WASHER;

  override async onInit(): Promise<void> {
    for (const [id, argument, dial] of CARDS) {
      const card = this.homey.flow.getActionCard(id);
      card.registerArgumentAutocompleteListener(argument, async (query: string, { device }: Args) =>
        device.dialChoices(dial).filter(({ name }) => name.toLowerCase().includes(query.toLowerCase())),
      );
      card.registerRunListener((args: Args & Record<string, { id: string }>) => args.device.setDial(dial, args[argument].id));
    }
  }
};
