import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { manageBuyingRole, type BuyingRoleInput } from 'src/domain/buying-roles';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

// With personId and role it assigns (or removes, with remove: true); with the deal alone it lists.
const handler = (payload: unknown, context: LogicFunctionExecutionContext) => {
  const input = readCommandInput<Omit<BuyingRoleInput, 'actor'>>(payload);

  return manageBuyingRole(new GraphqlCrmGateway(), { ...input, actor: resolveActor(context) });
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.buyingRoles,
  name: 'buying-roles',
  description: "Assigns, removes or lists the buying roles on a deal: who decides, who approves the COA, who signs the PO",
  timeoutSeconds: 15,
  handler,
  httpRouteTriggerSettings: { path: '/opportunities/buying-roles', httpMethod: 'POST', isAuthRequired: true },
});
