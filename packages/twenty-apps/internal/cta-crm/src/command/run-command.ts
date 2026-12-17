import type { CrmRecord } from 'src/domain/crm-gateway.type';
import { ESCALATION_CONTACT, findExcludedPartyMatch } from 'src/domain/excluded-parties';

import { checkApproval, hashCommandArguments, isApprovalBinding, isCommandPermitted, planRevision, type ApprovalBinding } from './approval-binding';
import { checkArguments } from './command-args';
import type { CommandContext, CommandDefinition, CommandOutcome, CommandPlan, UndoInstruction } from './command.types';
import type { Attachment } from './engine-client';
import { readInfeed, sheetImportPlan } from './infeed';
import { COMMANDS, findCommand, toolSpecs } from './registry';
import { planWithRules } from './rule-planner';

export const PROPOSAL_TTL_MS = 30 * 60_000;
const IMPORT_COMMAND = 'import-sheet';
const UNDO_COMMAND = 'undo';

// A confirm by id must carry back the approval that came with the preview (spec R-8.3-3).
export type CommandRequest = { text?: string; attachments?: Attachment[]; confirm?: string; cancel?: string; approval?: ApprovalBinding };

export type CommandReply = {
  status: 'answered' | 'needs_info' | 'proposed' | 'done' | 'refused' | 'cancelled' | 'menu' | 'failed';
  message: string;
  proposalId?: string;
  options?: string[];
  risk?: string;
  data?: unknown;
  approval?: ApprovalBinding & { proposalId: string };
};

const YES = /^(yes|y|ok|okay|confirm|go ahead|do it|sure|haan|ha|ji)\b/i;
const NO = /^(no|n|cancel|stop|don'?t|nahi|nah)\b/i;

export const MENU = [
  'I can help with:',
  '• Ask: "Any new enquiries today?", "Who should I chase today?", "Cheapest Bacopa extract quote?", "Tell me about Sami Labs", "What\'s overdue in service?"',
  '• Record: "Sami Labs wants 500 kg Ashwagandha 5% CIF Hamburg", "Ravi from Sami quoted Ashwagandha 5% at ₹2,450 a kg", "Add Ravi Kumar from Sami Labs, ravi@sami.example"',
  '• Quotes: "Draft a quote for the Sami enquiry at 15% margin in USD", "We won the Hamburg quote", "Lost the Dubai quote on price"',
  '• Service: "Open a complaint for Sami: COA missing for lot 42", "Close the COA case, we sent it"',
  '• Orders: "Give me today\'s orders for Tally"',
  '• Or attach a photo/PDF of a card or quote, or a CSV price sheet. Say "undo" to remove what you just added.',
].join('\n');

type Pending = { record: CrmRecord; command: string; args: Record<string, unknown>; argument?: string; conversation: { role: 'owner' | 'crm'; text: string }[] };

const latestPending = async (context: CommandContext, status: 'PROPOSED' | 'NEEDS_INFO'): Promise<Pending | undefined> => {
  const records = (await context.gateway.listRecordsWhere('commandLog', { status: { eq: status }, actor: { eq: context.actor } }, 20))
    .filter((record) => typeof record.expiresAt !== 'string' || new Date(record.expiresAt) > context.now)
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
  const record = records[0];
  if (record === undefined) return undefined;
  const conversation = (record.conversation as { turns?: Pending['conversation']; argument?: string } | null) ?? {};
  return { record, command: String(record.command), args: (record.commandArguments as Record<string, unknown>) ?? {}, conversation: conversation.turns ?? [], ...(conversation.argument ? { argument: conversation.argument } : {}) };
};

// The Risk field stores Twenty's UPPER_SNAKE_CASE select values.
const toStoredRisk = (risk: unknown) => (typeof risk === 'string' ? risk.toUpperCase() : risk);

const log = (context: CommandContext, data: Record<string, unknown>) =>
  context.gateway.createRecord('commandLog', { actor: context.actor, ...data, ...('risk' in data ? { risk: toStoredRisk(data.risk) } : {}) });

const expiresAt = (context: CommandContext) => new Date(context.now.getTime() + PROPOSAL_TTL_MS).toISOString();

// Builds the plan for a command name and arguments, including the two built-in commands.
const planFor = async (command: string, args: Record<string, unknown>, context: CommandContext): Promise<{ plan: CommandPlan; definition?: CommandDefinition; args?: Record<string, unknown> }> => {
  if (command === IMPORT_COMMAND) return { plan: sheetImportPlan(String(args.csv ?? ''), String(args.fileName ?? 'sheet.csv'), context) };
  if (command === UNDO_COMMAND) {
    const done = (await context.gateway.listRecordsWhere('commandLog', { status: { eq: 'DONE' }, actor: { eq: context.actor } }, 50))
      .filter((record) => record.undo !== null && record.undo !== undefined)
      .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))[0];
    const undo = done?.undo as UndoInstruction | undefined;
    if (done === undefined || undo === undefined) return { plan: { kind: 'refuse', message: 'There is nothing recent I can undo. Status changes (won, lost, closed) cannot be undone; change them back instead.' } };
    return {
      plan: {
        kind: 'proposal',
        preview: `Remove ${undo.label} that I added for "${String(done.name)}".`,
        execute: async () => {
          await context.gateway.deleteRecord(undo.objectName, undo.recordId);
          await context.gateway.updateRecord('commandLog', done.id, { status: 'UNDONE' });
          return { message: `Removed ${undo.label}.` };
        },
      },
    };
  }

  const definition = findCommand(command);
  if (definition === undefined) return { plan: { kind: 'refuse', message: MENU } };
  const check = checkArguments(definition, args);
  if (!check.ok) return { plan: { kind: 'ask', argument: check.argument, question: check.question, ...(check.options ? { options: check.options } : {}) }, definition };
  return { plan: await definition.plan(check.args, context), definition, args: check.args };
};

const riskOf = (command: string, definition: CommandDefinition | undefined) => (command === IMPORT_COMMAND || command === UNDO_COMMAND ? 'write' : (definition?.risk ?? 'read'));

const NOT_PERMITTED = 'This account is not allowed to make that kind of change. Ask Anish to widen it, or have someone who can do it.';

// Answers, asks one question, or stores a proposal; writes run only after confirm (ADR 0009).
const settle = async (
  context: CommandContext,
  { text, command, args, planner, model, conversation }: { text: string; command: string; args: Record<string, unknown>; planner: string; model?: string; conversation: Pending['conversation'] },
): Promise<CommandReply> => {
  const { plan, definition, args: checked } = await planFor(command, args, context);
  const risk = riskOf(command, definition);
  // The validated arguments are stored, so a confirmation replays exactly what was previewed.
  const base = { name: text.slice(0, 250), command, commandArguments: checked ?? args, risk, planner, model: model ?? null };

  switch (plan.kind) {
    case 'answer':
      await log(context, { ...base, status: 'ANSWERED', preview: plan.outcome.message.slice(0, 2000) });
      return { status: 'answered', message: plan.outcome.message, risk, ...(plan.outcome.data === undefined ? {} : { data: plan.outcome.data }) };
    case 'ask': {
      const turns = [...conversation, { role: 'owner' as const, text }, { role: 'crm' as const, text: plan.question }];
      const record = await log(context, { ...base, status: 'NEEDS_INFO', preview: plan.question, expiresAt: expiresAt(context), conversation: { turns, argument: plan.argument } });
      return { status: 'needs_info', message: plan.question, proposalId: record.id, ...(plan.options ? { options: plan.options } : {}), risk };
    }
    case 'refuse':
      await log(context, { ...base, status: 'REFUSED', preview: plan.message.slice(0, 2000) });
      return { status: 'refused', message: plan.message, risk };
    case 'proposal': {
      if (!isCommandPermitted(context.permissions, context.actor, risk)) {
        await log(context, { ...base, status: 'REFUSED', preview: NOT_PERMITTED });
        return { status: 'refused', message: NOT_PERMITTED, risk };
      }
      const approval: ApprovalBinding = { argumentsHash: hashCommandArguments(command, checked ?? args), revision: planRevision(plan.preview, risk), expiresAt: expiresAt(context) };
      const record = await log(context, { ...base, status: 'PROPOSED', preview: plan.preview.slice(0, 2000), expiresAt: approval.expiresAt, approvalBinding: approval });
      const ask = risk === 'external' ? 'This leaves the office. Reply "yes" to go ahead or "no" to cancel.' : 'Reply "yes" to go ahead or "no" to cancel.';
      return { status: 'proposed', message: `${plan.preview}\n${ask}`, proposalId: record.id, risk, approval: { proposalId: record.id, ...approval } };
    }
  }
};

const cancelWith = (context: CommandContext, record: CrmRecord, note?: string) =>
  context.gateway.updateRecord('commandLog', record.id, note === undefined ? { status: 'CANCELLED' } : { status: 'CANCELLED', preview: `${String(record.preview ?? '')}\n→ ${note}`.slice(0, 2000) });

// Runs a stored proposal only if the yes matches it exactly: same arguments, records unchanged
// since the preview, not expired, and the asker still allowed to do it.
const execute = async (context: CommandContext, record: CrmRecord, presented: ApprovalBinding | undefined): Promise<CommandReply> => {
  const command = String(record.command);
  const args = (record.commandArguments as Record<string, unknown>) ?? {};
  const stored = isApprovalBinding(record.approvalBinding) ? record.approvalBinding : undefined;
  const check = checkApproval({ presented, stored, storedArgumentsHash: hashCommandArguments(command, args), now: context.now });

  if (!check.ok) {
    if (check.reason === 'EXPIRED') {
      await cancelWith(context, record, 'Expired before the yes.');
      return { status: 'cancelled', message: 'That proposal expired (30 minutes). Please ask again.' };
    }
    if (check.reason === 'APPROVAL_MISSING') {
      return { status: 'refused', message: 'To go ahead, send back the approval that came with the preview (argumentsHash, revision and expiresAt), or answer "yes" in the chat.' };
    }
    await cancelWith(context, record, 'Refused: the proposal was changed after it was previewed.');
    return { status: 'refused', message: 'That proposal was changed after you saw it, so I did nothing. Please give the command again for a fresh preview.' };
  }

  const { plan, definition } = await planFor(command, args, context);
  const risk = riskOf(command, definition);
  if (!isCommandPermitted(context.permissions, context.actor, risk)) {
    await cancelWith(context, record, 'Refused at execution: not permitted for this account.');
    return { status: 'refused', message: NOT_PERMITTED, risk };
  }
  if (plan.kind !== 'proposal') {
    await cancelWith(context, record, 'Records changed before confirmation; ask again.');
    return { status: 'cancelled', message: plan.kind === 'answer' ? plan.outcome.message : 'Things changed since I asked. Please give the command again.' };
  }
  if (planRevision(plan.preview, risk) !== check.stored.revision) {
    await cancelWith(context, record, 'Records changed since the preview; a fresh preview was made.');
    const fresh = await settle(context, { text: String(record.name ?? command), command, args, planner: String(record.planner ?? 'rules'), conversation: [] });
    return { ...fresh, message: `Things changed since I showed you that, so I did nothing yet. Here is the up-to-date version:\n${fresh.message}` };
  }

  try {
    const outcome: CommandOutcome = await plan.execute();
    await context.gateway.updateRecord('commandLog', record.id, { status: 'DONE', preview: `${plan.preview}\n→ ${outcome.message}`.slice(0, 2000), undo: outcome.undo ?? null });
    return { status: 'done', message: outcome.message, ...(outcome.data === undefined ? {} : { data: outcome.data }) };
  } catch (error) {
    await context.gateway.updateRecord('commandLog', record.id, { status: 'FAILED', preview: `${plan.preview}\n→ failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 2000) });
    return { status: 'failed', message: 'Something went wrong and nothing was changed. Please try again, or tell the team.' };
  }
};

// A bare "yes" in chat answers the newest preview the asker saw, so it is bound to what was stored then.
const confirmById = async (context: CommandContext, id: string, approve: boolean, presented: ApprovalBinding | 'stored' | undefined): Promise<CommandReply> => {
  const record = await context.gateway.findRecord('commandLog', id);
  if (record === undefined || record.status !== 'PROPOSED' || record.actor !== context.actor) return { status: 'refused', message: 'That proposal is no longer waiting for an answer.' };
  if (!approve) {
    await cancelWith(context, record);
    return { status: 'cancelled', message: 'Cancelled. Nothing was changed.' };
  }
  return execute(context, record, presented === 'stored' ? (isApprovalBinding(record.approvalBinding) ? record.approvalBinding : undefined) : presented);
};

type PlannedText = { command: string; args: Record<string, unknown>; planner: string; model?: string } | { reply: CommandReply };

// AI first (budgeted, ledgered in twenty-cta), rules when AI is off or unsure, the menu last.
const understand = async (text: string, hints: Record<string, string | number>, conversation: Pending['conversation'], context: CommandContext): Promise<PlannedText> => {
  const rules = planWithRules(text);
  const ai = await context.engine.planCommand(text, toolSpecs(), conversation);

  if (ai.status === 'ok') {
    const output = ai.output;
    if (output.kind === 'tool_call' && findCommand(output.command) !== undefined) {
      return { command: output.command, args: { ...hints, ...output.arguments }, planner: `ai:${ai.model}`, model: `${ai.runId} ${ai.promptVersion}` };
    }
    if (output.kind === 'question') return { reply: { status: 'needs_info', message: output.question } };
    if (rules === undefined) return { reply: { status: 'menu', message: output.kind === 'not_supported' ? `${output.reply}\n\n${MENU}` : MENU } };
  }
  if (rules === undefined) return { reply: { status: 'menu', message: `I didn't catch that.\n\n${MENU}` } };
  if (rules.command === 'help') return { reply: { status: 'menu', message: MENU } };
  return { command: rules.command, args: { ...hints, ...rules.arguments }, planner: 'rules' };
};

export const handleCommand = async (request: CommandRequest, context: CommandContext): Promise<CommandReply> => {
  if (request.confirm) return confirmById(context, request.confirm, true, isApprovalBinding(request.approval) ? request.approval : undefined);
  if (request.cancel) return confirmById(context, request.cancel, false, undefined);

  const text = (request.text ?? '').trim().slice(0, 4000);
  const attachments = request.attachments ?? [];
  if (text === '' && attachments.length === 0) return { status: 'menu', message: MENU };

  if (findExcludedPartyMatch([text]) !== undefined) {
    await log(context, { name: text.slice(0, 250), status: 'REFUSED', risk: 'read', planner: 'guard', preview: 'Excluded party' });
    return { status: 'refused', message: `This mentions SA Rawther Spices. I won't act on it; please take it to ${ESCALATION_CONTACT}.` };
  }

  // A bare yes/no answers the newest proposal, so chat and MCP clients need no IDs.
  if (attachments.length === 0 && (YES.test(text) || NO.test(text)) && text.split(/\s+/).length <= 4) {
    const proposal = await latestPending(context, 'PROPOSED');
    if (proposal !== undefined) return confirmById(context, proposal.record.id, YES.test(text), 'stored');
    if (YES.test(text)) return { status: 'refused', message: 'There is nothing waiting for a yes right now.' };
  }
  if (/^(undo|take (that|it) back|remove (what|that) you (just )?added)\b/i.test(text)) {
    return settle(context, { text, command: UNDO_COMMAND, args: {}, planner: 'rules', conversation: [] });
  }

  // A short reply to an open question fills in that one missing value.
  const waiting = attachments.length === 0 ? await latestPending(context, 'NEEDS_INFO') : undefined;
  if (waiting?.argument !== undefined && planWithRules(text) === undefined && text.length <= 120) {
    await context.gateway.updateRecord('commandLog', waiting.record.id, { status: 'CANCELLED' });
    return settle(context, { text: `${String(waiting.record.name)} → ${text}`, command: waiting.command, args: { ...waiting.args, [waiting.argument]: text }, planner: String(waiting.record.planner ?? 'rules'), conversation: waiting.conversation });
  }

  const infeed = await readInfeed(attachments, text, context);
  if (infeed.kind === 'reply') return { status: 'refused', message: infeed.message };
  if (infeed.kind === 'sheet') return settle(context, { text: text || `Import ${infeed.fileName}`, command: IMPORT_COMMAND, args: { csv: infeed.csv, fileName: infeed.fileName }, planner: 'rules', conversation: [] });

  const understood = await understand(infeed.text, infeed.hints, [], context);
  if ('reply' in understood) {
    await log(context, { name: text.slice(0, 250), status: understood.reply.status === 'needs_info' ? 'NEEDS_INFO' : 'ANSWERED', risk: 'read', planner: 'none', preview: understood.reply.message.slice(0, 2000) });
    return understood.reply;
  }
  return settle(context, { text: text || infeed.text, ...understood, conversation: [] });
};

export const commandCatalogue = () => COMMANDS.map((command) => ({ name: command.name, summary: command.summary, risk: command.risk, examples: command.examples }));
