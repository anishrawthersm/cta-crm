// Spec §12.2 sample events plus the CTA events emitted so far. Add a type here before emitting it.
export const EVENT_TYPES = [
  'crm.lead.converted',
  'crm.opportunity.stage_changed',
  'comm.message.received',
  'comm.delivery.changed',
  'comm.consent.changed',
  'integration.sync.failed',
  'ai.action.executed',
  'comm.message.deleted',
  'comm.identity.link_requested',
  'integration.connection.changed',
  'integration.sync.requested',
  'crm.lead.captured',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];
