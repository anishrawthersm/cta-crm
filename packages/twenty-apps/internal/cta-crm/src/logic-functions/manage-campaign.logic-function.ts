import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { fail } from 'src/domain/command-result';
import {
  approveCampaign,
  cancelCampaign,
  checkCampaign,
  previewTemplate,
  publishTemplate,
  readCampaignSettings,
  reviseTemplate,
  testSendTemplate,
  updateListMembers,
} from 'src/domain/email-campaigns';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { createCampaignEnginePorts } from './campaign-engine-ports';
import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

type ManageCampaignInput =
  | { action: 'publish-template' | 'revise-template'; templateId: string }
  | { action: 'preview-template'; templateId: string; personId: string }
  | { action: 'test-send'; templateId: string; to: string; personId?: string }
  | { action: 'list-members'; listId: string; add?: string[]; remove?: string[] }
  | { action: 'check' | 'approve' | 'report'; campaignId: string }
  | { action: 'cancel'; campaignId: string; reason: string };

const handler = async (payload: unknown, context: LogicFunctionExecutionContext) => {
  const gateway = new GraphqlCrmGateway();
  const actor = resolveActor(context);
  const settings = readCampaignSettings(process.env);
  const ports = createCampaignEnginePorts();
  const input = readCommandInput<ManageCampaignInput>(payload);

  switch (input.action) {
    case 'publish-template':
      return publishTemplate(gateway, { templateId: input.templateId, actor });
    case 'revise-template':
      return reviseTemplate(gateway, { templateId: input.templateId });
    case 'preview-template':
      return previewTemplate(gateway, { templateId: input.templateId, personId: input.personId });
    case 'test-send':
      return testSendTemplate(gateway, ports, { templateId: input.templateId, to: input.to, ...(input.personId === undefined ? {} : { personId: input.personId }) }, settings);
    case 'list-members':
      return updateListMembers(gateway, input);
    case 'check':
      return checkCampaign(gateway, { campaignId: input.campaignId }, settings);
    case 'approve':
      return approveCampaign(gateway, { campaignId: input.campaignId, actor }, settings);
    case 'cancel':
      return cancelCampaign(gateway, { campaignId: input.campaignId, actor, reason: input.reason });
    case 'report': {
      const report = await ports.report(input.campaignId);
      return report.ok ? { ok: true, ...report.report } : fail('VALIDATION_FAILED', `Report unavailable: ${report.reason}`);
    }
    default:
      return fail('VALIDATION_FAILED', 'action must be publish-template, revise-template, preview-template, test-send, list-members, check, approve, cancel or report');
  }
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.manageCampaign,
  name: 'manage-campaign',
  description: 'Email templates (publish, revise, preview, internal test send), list members, and campaign check, approval, cancel and report',
  timeoutSeconds: 60,
  handler,
  httpRouteTriggerSettings: { path: '/campaigns/manage', httpMethod: 'POST', isAuthRequired: true },
});
