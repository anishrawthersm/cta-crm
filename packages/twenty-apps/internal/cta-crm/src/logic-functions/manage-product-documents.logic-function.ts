import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { fail } from 'src/domain/command-result';
import {
  approveDocument,
  attachDocument,
  buildBuyerDocumentPacks,
  rejectDocument,
  submitDocument,
} from 'src/domain/product-documents';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

type ManageDocumentInput =
  | { action: 'submit' | 'approve'; documentId: string }
  | { action: 'reject'; documentId: string; reason: string }
  | { action: 'attach'; documentId: string; quotationId?: string; serviceCaseId?: string }
  | { action: 'buyer-pack'; productId?: string };

const handler = async (payload: unknown, context: LogicFunctionExecutionContext) => {
  const gateway = new GraphqlCrmGateway();
  const actor = resolveActor(context);
  const input = readCommandInput<ManageDocumentInput>(payload);

  switch (input.action) {
    case 'submit':
      return submitDocument(gateway, { documentId: input.documentId, actor });
    case 'approve':
      return approveDocument(gateway, { documentId: input.documentId, actor });
    case 'reject':
      return rejectDocument(gateway, { documentId: input.documentId, actor, reason: input.reason });
    case 'attach':
      return attachDocument(gateway, { ...input, actor });
    case 'buyer-pack': {
      const products = typeof input.productId === 'string' && input.productId !== '' ? await gateway.findRecords('product', [input.productId]) : await gateway.listRecords('product', 2000);
      if (products.length === 0) return fail('NOT_FOUND', `product ${input.productId ?? ''} not found`);
      const documents = await gateway.listRecords('productDocument', 5000);
      return { ok: true, products: buildBuyerDocumentPacks(products, documents, new Date()) };
    }
    default:
      return fail('VALIDATION_FAILED', 'action must be submit, approve, reject, attach or buyer-pack');
  }
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.manageProductDocuments,
  name: 'manage-product-documents',
  description: 'Product documents (COA, MSDS, spec sheet, certificates): submit, approve or send back a version, link an approved one to a quotation or case, and list what a buyer can receive',
  timeoutSeconds: 30,
  handler,
  httpRouteTriggerSettings: { path: '/product-documents/manage', httpMethod: 'POST', isAuthRequired: true },
});
