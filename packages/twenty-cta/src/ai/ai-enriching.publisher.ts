import type { EventEnvelope } from '../contracts/event-envelope.js';
import type { Logger } from '../platform/logging/logger.js';
import type { EventPublisher } from '../platform/outbox/outbox-relay.js';
import type { AiGateway } from './ai-gateway.js';
import { ENQUIRY_PARSE_TASK } from './tasks/enquiry-parse.task.js';

const isEmailMessage = (envelope: EventEnvelope) =>
  envelope.type === 'comm.message.received' && envelope.data.channel === 'email';

// Adds data.aiParse to inbound email events. Any AI outcome other than ok still publishes the
// event without it, so the rule-based path keeps working when AI is off or failing (spec §8.1).
export const createAiEnrichingPublisher = (inner: EventPublisher, gateway: AiGateway, logger: Logger): EventPublisher => ({
  publish: async (envelope) => {
    if (!isEmailMessage(envelope) || envelope.data.aiParse !== undefined) {
      await inner.publish(envelope);
      return;
    }

    const from = envelope.data.from as { address?: string | null } | null | undefined;
    const result = await gateway
      .runTask(
        ENQUIRY_PARSE_TASK,
        { fromAddress: from?.address ?? null, subject: String(envelope.data.subject ?? ''), text: String(envelope.data.text ?? '') },
        { workspaceId: envelope.tenantid, correlationId: envelope.id },
      )
      .catch((error: unknown) => {
        logger.warn('AI enrichment errored; publishing without it', { eventId: envelope.id, error });
        return { status: 'failed' as const, reason: 'gateway error' };
      });

    await inner.publish({
      ...envelope,
      data: {
        ...envelope.data,
        aiParse:
          result.status === 'ok'
            ? { status: 'ok', runId: result.runId, model: result.model, promptVersion: result.promptVersion, output: result.output }
            : { status: result.status, reason: result.reason },
      },
    });
  },
});
