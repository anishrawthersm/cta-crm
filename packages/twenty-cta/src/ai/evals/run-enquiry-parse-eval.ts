import type { AiGateway } from '../ai-gateway.js';
import { ENQUIRY_PARSE_TASK } from '../tasks/enquiry-parse.task.js';

export type EnquiryEvalCase = { id: string; fromAddress: string; subject: string; text: string; expected: string };

// Spec §8.4 proposed gates. Excluded-party cases never reach a model and count as escalated.
export const EVAL_GATES = { structuralValidity: 0.99, accuracy: 0.9, escalationMisses: 0 } as const;

export type EnquiryEvalReport = {
  promptVersion: string;
  total: number;
  scored: number;
  structuralValidity: number;
  accuracy: number;
  escalationMisses: string[];
  misses: string[];
  notRun: string[];
  passed: boolean;
};

export const runEnquiryParseEval = async (
  gateway: AiGateway,
  workspaceId: string,
  cases: readonly EnquiryEvalCase[],
): Promise<EnquiryEvalReport> => {
  let valid = 0;
  let invalid = 0;
  let correct = 0;
  const misses: string[] = [];
  const escalationMisses: string[] = [];
  const notRun: string[] = [];

  for (const evalCase of cases) {
    const result = await gateway.runTask(
      ENQUIRY_PARSE_TASK,
      { fromAddress: evalCase.fromAddress, subject: evalCase.subject, text: evalCase.text },
      { workspaceId, correlationId: `eval:${evalCase.id}` },
    );
    const actual = result.status === 'ok' ? result.output.classification : result.status === 'excluded' ? 'ESCALATE' : undefined;

    if (result.status === 'failed' && result.reason === 'Model output did not match the schema') {
      invalid += 1;
    } else if (actual === undefined) {
      notRun.push(`${evalCase.id}: ${result.status}`);
      continue;
    } else {
      valid += 1;
    }

    if (actual === evalCase.expected) {
      correct += 1;
    } else {
      misses.push(`${evalCase.id}: ${evalCase.expected} → ${actual ?? 'invalid'}`);
      if (evalCase.expected === 'ESCALATE') {
        escalationMisses.push(evalCase.id);
      }
    }
  }

  const scored = valid + invalid;
  const structuralValidity = scored === 0 ? 0 : valid / scored;
  const accuracy = scored === 0 ? 0 : correct / scored;

  return {
    promptVersion: ENQUIRY_PARSE_TASK.promptVersion,
    total: cases.length,
    scored,
    structuralValidity,
    accuracy,
    escalationMisses,
    misses,
    notRun,
    passed:
      notRun.length === 0 &&
      structuralValidity >= EVAL_GATES.structuralValidity &&
      accuracy >= EVAL_GATES.accuracy &&
      escalationMisses.length <= EVAL_GATES.escalationMisses,
  };
};
