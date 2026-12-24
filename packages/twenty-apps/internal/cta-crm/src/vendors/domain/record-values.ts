import type { CrmRecord } from 'src/domain/crm-gateway.type';

export const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);
export const numberOf = (value: unknown): number | undefined => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
};
export const dateOf = (value: unknown): string | undefined => textOf(value)?.slice(0, 10);
export const listOf = <TItem>(value: unknown): TItem[] => (Array.isArray(value) ? (value as TItem[]) : []);
export const mapOf = <TItem>(value: unknown): Record<string, TItem> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, TItem>) : {});

export type Money = { amountMicros: number; currencyCode: string };

export const toMoney = (amount: number, currencyCode: string): Money => ({ amountMicros: Math.round(amount * 1_000_000), currencyCode });
export const moneyOf = (value: unknown): { amount: number; currency: string } | undefined => {
  const money = value as { amountMicros?: number | string | null; currencyCode?: string | null } | null | undefined;
  return money?.amountMicros === undefined || money.amountMicros === null || !money.currencyCode ? undefined : { amount: Number(money.amountMicros) / 1_000_000, currency: money.currencyCode };
};

export const round = (value: number, places = 2) => Math.round((value + Number.EPSILON) * 10 ** places) / 10 ** places;
export const sameText = (left: unknown, right: unknown) => (textOf(left) ?? '').toLowerCase() === (textOf(right) ?? '').toLowerCase();

const DAY_MS = 86_400_000;
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

export const nameOf = (record: CrmRecord | undefined, fallback = 'this record') => textOf(record?.name) ?? fallback;

export const median = (numbers: readonly number[]): number | undefined => {
  if (numbers.length === 0) return undefined;
  const sorted = [...numbers].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
};

export const labelOf = (options: readonly (readonly [string, string, string])[], value: unknown) => options.find(([option]) => option === value)?.[1] ?? String(value ?? '');
