import { round } from './record-values';

// Each answer is 0 to 4. The weights follow the build guide, with its two software questions (data
// and access) replaced by the two that matter for an ingredient: food safety and regulation.
const LEVEL_POINTS: Record<string, number> = { NONE: 0, LOW: 1, MEDIUM: 2, HIGH: 3, SEVERE: 4 };

export const RISK_QUESTIONS = [
  ['riskSupply', 0.35],
  ['riskSafety', 0.3],
  ['riskRegulatory', 0.2],
  ['riskReplacement', 0.15],
] as const;

export type RiskTier = 'LOW' | 'MEDIUM' | 'HIGH' | 'UNRATED';

export const RISK_TIER_ORDER: Record<RiskTier, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, UNRATED: 3 };

export const tierForScore = (score: number): RiskTier => (score >= 70 ? 'HIGH' : score >= 35 ? 'MEDIUM' : 'LOW');

// One unknown answer leaves the vendor unrated; it never counts as zero.
export const rateRisk = (answers: Record<string, unknown>): { score: number | null; tier: RiskTier } => {
  const points = RISK_QUESTIONS.map(([name, weight]) => {
    const level = LEVEL_POINTS[String(answers[name] ?? 'UNKNOWN')];
    return level === undefined ? undefined : level * weight;
  });
  if (points.some((value) => value === undefined)) return { score: null, tier: 'UNRATED' };

  const score = round(25 * (points as number[]).reduce((sum, value) => sum + value, 0), 1);
  return { score, tier: tierForScore(score) };
};
