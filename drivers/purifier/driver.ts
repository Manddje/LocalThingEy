import { PURIFIER, PurifierMode } from '../../lib/devices/purifier';
import { ApplianceDriver } from '../../lib/homey/appliance-driver';
import type { PurifierDevice } from '../../lib/homey/purifier-device';

type Args = { device: PurifierDevice; mode: PurifierMode };
type SetArgs = { device: PurifierDevice; mode: PurifierMode | { id: PurifierMode } };

module.exports = class AirPurifierDriver extends ApplianceDriver {
  protected readonly type = PURIFIER;

  override async onInit(): Promise<void> {
    const { flow } = this.homey;
    const setMode = flow.getActionCard('purifier_set_mode');
    setMode.registerArgumentAutocompleteListener('mode', async (query: string, { device }: Pick<Args, 'device'>) =>
      device.modeChoices().filter(({ name }) => name.toLowerCase().includes(query.toLowerCase())),
    );
    // A Flow made when the card had a fixed list stored the mode itself.
    setMode.registerRunListener(async ({ device, mode }: SetArgs) => {
      const id = typeof mode === 'string' ? mode : mode.id;
      await device.setMode(id);
      await device.setCapabilityValue('purifier_mode', id).catch(device.error);
    });
    flow
      .getConditionCard('purifier_mode_is')
      .registerRunListener(({ device, mode }: Args) => device.getCapabilityValue('purifier_mode') === mode);
  }
};
