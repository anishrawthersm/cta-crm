import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { csvErpAdapter } from 'src/domain/erp-adapter';
import { exportOrderRequests } from 'src/domain/order-export.commands';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';

// CSV until Anish chooses the ERP (Tally, Zoho Books or other); swap the adapter, keep the command.
const handler = (payload: unknown) => exportOrderRequests(new GraphqlCrmGateway(), csvErpAdapter, readCommandInput<{ batchId?: string }>(payload ?? {}));

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.exportOrderRequests,
  name: 'export-order-requests',
  description: 'Exports pending order requests as a CSV batch for the ERP or accounts team',
  timeoutSeconds: 60,
  handler,
  httpRouteTriggerSettings: { path: '/orders/export', httpMethod: 'POST', isAuthRequired: true },
});
