import type { CrmGateway } from 'src/domain/crm-gateway.type';
import type { ActionContext } from 'src/vendors/actions/vendor-action.types';
import { loadActor, parseVendorTeam } from 'src/vendors/domain/vendor-team';

import { readVendorSettings } from './read-vendor-settings';

export const buildActionContext = async (gateway: CrmGateway, actorId: string, now: Date = new Date()): Promise<ActionContext> => ({
  gateway,
  actor: await loadActor(gateway, actorId),
  team: parseVendorTeam(process.env.CTA_VENDOR_TEAM),
  settings: readVendorSettings(),
  now,
});
