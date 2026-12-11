import { z } from 'zod';

import { EVENT_TYPES } from './event-types.js';

// CloudEvents 1.0 attributes plus CTA extensions. Extension names follow the
// CloudEvents rule of lowercase alphanumerics only.
export const eventEnvelopeSchema = z
  .object({
    specversion: z.literal('1.0'),
    id: z.uuid(),
    source: z.string().min(1).startsWith('/'),
    type: z.enum(EVENT_TYPES),
    time: z.iso.datetime({ offset: true }),
    subject: z.string().min(1).optional(),
    datacontenttype: z.literal('application/json'),
    dataschema: z.string().min(1).optional(),
    schemaversion: z.string().regex(/^\d+$/),
    tenantid: z.uuid(),
    correlationid: z.string().min(1),
    causationid: z.string().min(1).optional(),
    providertime: z.iso.datetime({ offset: true }).optional(),
    ingestedtime: z.iso.datetime({ offset: true }).optional(),
    data: z.record(z.string(), z.unknown()),
  })
  .strict();

export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;

export type CreateEventEnvelopeInput = Omit<
  EventEnvelope,
  'specversion' | 'datacontenttype' | 'schemaversion'
> & { schemaversion?: string };

export const createEventEnvelope = (
  input: CreateEventEnvelopeInput,
): EventEnvelope =>
  eventEnvelopeSchema.parse({
    specversion: '1.0',
    datacontenttype: 'application/json',
    schemaversion: '1',
    ...input,
  });

export const parseEventEnvelope = (value: unknown): EventEnvelope =>
  eventEnvelopeSchema.parse(value);
