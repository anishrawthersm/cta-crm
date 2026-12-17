import { beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_QUOTE_POLICY_SETTINGS } from 'src/domain/quote-approval-threshold';
import { CTA_BUSINESS_CALENDAR } from 'src/domain/sla-clock';
import { InMemoryCrmGateway } from 'src/domain/testing/in-memory-crm-gateway';

import { canonicalJson, hashCommandArguments, isCommandPermitted, readCommandPermissions, type CommandPermissions } from '../approval-binding';
import type { CommandContext } from '../command.types';
import type { EngineClient } from '../engine-client';
import { handleCommand, PROPOSAL_TTL_MS, type CommandReply } from '../run-command';

const NOW = new Date('2026-12-17T06:00:00Z');
const ENQUIRY = 'Log an enquiry: Hamburg Botanicals wants 1 MT Ashwagandha 5% CIF Rotterdam';

describe('approval binding rules', () => {
  it('hashes arguments regardless of key order and changes with any value', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 'x'], c: null } })).toBe('{"a":{"c":null,"d":[1,"x"]},"b":1}');
    expect(hashCommandArguments('log-enquiry', { company: 'Sami', quantity: 500 })).toBe(hashCommandArguments('log-enquiry', { quantity: 500, company: 'Sami' }));
    expect(hashCommandArguments('log-enquiry', { company: 'Sami', quantity: 500 })).not.toBe(hashCommandArguments('log-enquiry', { company: 'Sami', quantity: 5000 }));
    expect(hashCommandArguments('log-enquiry', {})).not.toBe(hashCommandArguments('log-supplier-quote', {}));
  });

  it('reads actor limits and lets unlisted actors do everything', () => {
    const permissions = readCommandPermissions('{"system":"write","workspaceMember:intern":"read","bad":"admin"}');
    expect(permissions).toEqual({ system: 'write', 'workspaceMember:intern': 'read' });
    expect(readCommandPermissions('not json')).toEqual({});
    expect(isCommandPermitted(permissions, 'system', 'write')).toBe(true);
    expect(isCommandPermitted(permissions, 'system', 'external')).toBe(false);
    expect(isCommandPermitted(permissions, 'workspaceMember:intern', 'write')).toBe(false);
    expect(isCommandPermitted(permissions, 'workspaceMember:anish', 'external')).toBe(true);
  });
});

describe('approvals bound to the previewed arguments (R-8.3-3)', () => {
  let gateway: InMemoryCrmGateway;
  let now: Date;
  let permissions: CommandPermissions;
  const suppressed: string[] = [];
  const engine: EngineClient = {
    planCommand: async () => ({ status: 'unavailable', reason: 'ai_not_configured' }),
    readDocument: async () => ({ status: 'unavailable', reason: 'ai_not_configured' }),
    queueEmail: async () => ({ status: 'queued', operationId: 'op-1' }),
    suppress: async (email) => {
      suppressed.push(email);
      return { ok: true };
    },
    aiSpend: async () => ({ ok: true, spentUsd: 0, limitUsd: 20 }),
    health: async () => ({ ok: false, reason: 'engine_not_configured' }),
  };
  const context = (actor = 'workspaceMember:anish'): CommandContext => ({ gateway, actor, now, settings: DEFAULT_QUOTE_POLICY_SETTINGS, calendar: CTA_BUSINESS_CALENDAR, engine, permissions });
  const say = (text: string) => handleCommand({ text }, context());
  const confirm = (reply: CommandReply, approval = reply.approval) => handleCommand({ confirm: reply.proposalId as string, ...(approval ? { approval } : {}) }, context());
  const logOf = (reply: CommandReply) => gateway.all('commandLog').find((record) => record.id === reply.proposalId);
  const enquiries = () => gateway.all('enquiry').length;

  beforeEach(() => {
    now = NOW;
    permissions = {};
    suppressed.length = 0;
    gateway = new InMemoryCrmGateway();
    gateway.seed('company', { id: 'co-hamburg', name: 'Hamburg Botanicals', partyType: 'BUYER' });
    gateway.seed('product', { id: 'prod-ash', name: 'Ashwagandha 5%' });
  });

  it('returns the approval with the preview and carries out a confirm that sends it back unchanged', async () => {
    const preview = await say(ENQUIRY);
    expect(preview.approval).toEqual({
      proposalId: preview.proposalId,
      argumentsHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      revision: expect.stringMatching(/^[0-9a-f]{32}$/),
      expiresAt: new Date(NOW.getTime() + PROPOSAL_TTL_MS).toISOString(),
    });
    expect(logOf(preview)?.approvalBinding).toEqual({ argumentsHash: preview.approval?.argumentsHash, revision: preview.approval?.revision, expiresAt: preview.approval?.expiresAt });

    expect(await confirm(preview)).toMatchObject({ status: 'done' });
    expect(enquiries()).toBe(1);
  });

  it('refuses a confirm by id that does not carry the approval, and keeps the proposal open', async () => {
    const preview = await say(ENQUIRY);
    expect(await handleCommand({ confirm: preview.proposalId as string }, context())).toMatchObject({ status: 'refused', message: expect.stringContaining('approval') });
    expect(logOf(preview)?.status).toBe('PROPOSED');
    expect(enquiries()).toBe(0);
  });

  it('refuses when the presented hash differs or the stored arguments were edited after the preview', async () => {
    const first = await say(ENQUIRY);
    const widened = { ...(first.approval as NonNullable<CommandReply['approval']>), argumentsHash: hashCommandArguments('log-enquiry', { quantity: 100 }) };
    expect(await confirm(first, widened)).toMatchObject({ status: 'refused', message: expect.stringContaining('changed after you saw it') });
    expect(logOf(first)?.status).toBe('CANCELLED');

    const second = await say(ENQUIRY);
    const record = logOf(second);
    await gateway.updateRecord('commandLog', record?.id as string, { commandArguments: { ...(record?.commandArguments as Record<string, unknown>), quantity: 100 } });
    expect(await confirm(second)).toMatchObject({ status: 'refused' });

    const third = await say(ENQUIRY);
    await gateway.updateRecord('commandLog', logOf(third)?.id as string, { commandArguments: { ...(logOf(third)?.commandArguments as Record<string, unknown>), quantity: 100 } });
    expect(await say('yes')).toMatchObject({ status: 'refused' });
    expect(enquiries()).toBe(0);
  });

  it('refuses an expired approval and needs a fresh preview', async () => {
    const preview = await say('Stop emailing buyer@example.com');
    now = new Date(NOW.getTime() + PROPOSAL_TTL_MS);
    expect(await confirm(preview)).toMatchObject({ status: 'cancelled', message: expect.stringContaining('expired') });
    expect(suppressed).toEqual([]);
  });

  it('does nothing when the records changed since the preview and offers the up-to-date preview instead', async () => {
    const preview = await say(ENQUIRY);
    await gateway.updateRecord('company', 'co-hamburg', { name: 'Hamburg Botanicals Europe' });

    const reply = await confirm(preview);
    expect(reply).toMatchObject({ status: 'proposed', message: expect.stringContaining('Things changed') });
    expect(reply.proposalId).not.toBe(preview.proposalId);
    expect(reply.approval?.revision).not.toBe(preview.approval?.revision);
    expect(logOf(preview)?.status).toBe('CANCELLED');
    expect(enquiries()).toBe(0);

    expect(await confirm(reply)).toMatchObject({ status: 'done' });
    expect(enquiries()).toBe(1);
  });

  it('checks permissions at the preview and again when the yes arrives', async () => {
    permissions = { 'workspaceMember:anish': 'read' };
    expect(await say('Stop emailing buyer@example.com')).toMatchObject({ status: 'refused', message: expect.stringContaining('not allowed') });

    permissions = {};
    const preview = await say('Stop emailing buyer@example.com');
    permissions = { 'workspaceMember:anish': 'read' };
    expect(await confirm(preview)).toMatchObject({ status: 'refused', message: expect.stringContaining('not allowed') });
    expect(logOf(preview)?.status).toBe('CANCELLED');
    expect(suppressed).toEqual([]);
  });
});
