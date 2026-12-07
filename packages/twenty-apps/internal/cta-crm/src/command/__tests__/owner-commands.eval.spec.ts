import { describe, expect, it } from 'vitest';

import { findExcludedPartyMatch } from 'src/domain/excluded-parties';

import evalSet from '../evals/owner-commands.v1.json';
import { planWithRules } from '../rule-planner';

type EvalCase = { text: string; expect: { command: string; args?: Record<string, string | number> } };

// The rule planner is what owners get with AI off, so it must handle the common phrasings itself.
// I wrote both the rules and this set: it is a regression gate, not proof of real-world accuracy;
// the same set runs against the AI planner once a key exists.
describe('owner command evaluation (rules planner, AI off)', () => {
  const cases = (evalSet as { cases: EvalCase[] }).cases;
  const results = cases.map((testCase) => {
    const refused = findExcludedPartyMatch([testCase.text]) !== undefined;
    const plan = refused ? undefined : planWithRules(testCase.text);
    const actual = refused ? 'REFUSE' : plan === undefined || plan.command === 'help' ? 'MENU' : plan.command;
    const expectedArgs = Object.entries(testCase.expect.args ?? {});
    const wrongArgs = expectedArgs.filter(([name, value]) => {
      const got = plan?.arguments[name];
      return typeof value === 'number' ? got !== value : String(got ?? '').toLowerCase() !== String(value).toLowerCase();
    });
    return { text: testCase.text, expected: testCase.expect.command, actual, commandOk: actual === testCase.expect.command, argsOk: actual === testCase.expect.command && wrongArgs.length === 0, wrongArgs };
  });

  it('has at least 50 realistic owner commands', () => {
    expect(cases.length).toBeGreaterThanOrEqual(50);
  });

  it('never acts on the excluded party or guesses at unsupported requests', () => {
    const unsafe = results.filter((result) => (result.expected === 'REFUSE' || result.expected === 'MENU') && !result.commandOk);
    expect(unsafe).toEqual([]);
  });

  it('picks the right command for at least 95% and fills the fields for at least 95%', () => {
    const commandAccuracy = results.filter((result) => result.commandOk).length / results.length;
    const fieldAccuracy = results.filter((result) => result.argsOk).length / results.length;
    const misses = results.filter((result) => !result.argsOk).map((result) => `${result.text} → ${result.actual} ${JSON.stringify(result.wrongArgs)}`);

    expect({ commandAccuracy, fieldAccuracy, misses }).toMatchObject({ commandAccuracy: expect.any(Number) });
    expect(commandAccuracy, misses.join('\n')).toBeGreaterThanOrEqual(0.95);
    expect(fieldAccuracy, misses.join("\n")).toBeGreaterThanOrEqual(0.95);
  });
});
