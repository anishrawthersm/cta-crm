import type { CrmRecord } from 'src/domain/crm-gateway.type';

import { moneyOf, numberOf, round } from './record-values';

export type LandedCost = { goodsInr: number; dutyInr: number; freightInr: number; otherInr: number; totalInr: number; perKgInr: number; rate: number; ratesAsOf: string | null };
export type ExchangeRates = { fxRatesToInr: Readonly<Record<string, number>>; fxRatesAsOf?: string };

// GST that CTA claims back is not a cost, so quotes are entered before GST.
export const landedCost = (quote: CrmRecord | Record<string, unknown>, quantityKg: number, rates: ExchangeRates): { ok: true; cost: LandedCost } | { ok: false; problem: string } => {
  const price = moneyOf(quote.pricePerKg);
  if (price === undefined || price.amount <= 0) return { ok: false, problem: 'The quote has no price' };
  if (!(quantityKg > 0)) return { ok: false, problem: 'The quantity is missing' };

  const inInr = (money: { amount: number; currency: string } | undefined): number | undefined => {
    if (money === undefined) return 0;
    const rate = money.currency === 'INR' ? 1 : rates.fxRatesToInr[money.currency];
    return rate === undefined ? undefined : money.amount * rate;
  };
  const isForeign = [price, moneyOf(quote.freightTotal), moneyOf(quote.otherCharges)].some((money) => money !== undefined && money.currency !== 'INR');
  if (isForeign && rates.fxRatesAsOf === undefined) return { ok: false, problem: 'The exchange rates have no date. Set fxRatesAsOf in the vendor settings' };

  const goods = inInr({ amount: price.amount * quantityKg, currency: price.currency });
  const freight = inInr(moneyOf(quote.freightTotal));
  const other = inInr(moneyOf(quote.otherCharges));
  if (goods === undefined || freight === undefined || other === undefined) return { ok: false, problem: `There is no exchange rate for ${price.currency}` };

  const duty = (goods * (numberOf(quote.dutyPercent) ?? 0)) / 100;
  const total = goods + duty + freight + other;
  return {
    ok: true,
    cost: { goodsInr: round(goods), dutyInr: round(duty), freightInr: round(freight), otherInr: round(other), totalInr: round(total), perKgInr: round(total / quantityKg, 4), rate: price.currency === 'INR' ? 1 : (rates.fxRatesToInr[price.currency] as number), ratesAsOf: isForeign ? (rates.fxRatesAsOf ?? null) : null },
  };
};
