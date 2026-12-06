export type ParsedPrice = { amountMicros: number; currencyCode: string };

const CURRENCY_HINTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/₹|\binr\b|\brs\.?|\brupees?\b/i, 'INR'],
  [/\$|\busd\b/i, 'USD'],
  [/€|\beur\b/i, 'EUR'],
];

// Accepts sheet spellings such as "₹ 1,250.50", "1250/-", "Rs.900 per kg", "USD 42.5".
export const parsePrice = (raw: string, defaultCurrency: string): ParsedPrice | undefined => {
  const numeric = /(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d+))?/.exec(raw);

  if (numeric === null) {
    return undefined;
  }

  const value = Number(`${(numeric[1] as string).replace(/,/g, '')}.${numeric[2] ?? '0'}`);

  if (!Number.isFinite(value) || value <= 0) {
    return undefined;
  }

  const currencyCode = CURRENCY_HINTS.find(([pattern]) => pattern.test(raw))?.[1] ?? defaultCurrency;

  return { amountMicros: Math.round(value * 1_000_000), currencyCode };
};

// Indian sheets write day first; ISO dates are accepted too. Returns YYYY-MM-DD.
export const parseSheetDate = (raw: string): string | undefined => {
  const trimmed = raw.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  const dayFirst = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(trimmed);
  const parts = iso
    ? { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) }
    : dayFirst
      ? {
          year: Number(dayFirst[3]) < 100 ? 2000 + Number(dayFirst[3]) : Number(dayFirst[3]),
          month: Number(dayFirst[2]),
          day: Number(dayFirst[1]),
        }
      : undefined;

  if (parts === undefined) {
    return undefined;
  }

  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));

  return date.getUTCMonth() === parts.month - 1 && date.getUTCDate() === parts.day
    ? date.toISOString().slice(0, 10)
    : undefined;
};

const COMPANY_SUFFIXES =
  /\b(private limited|pvt\.? ltd\.?|pvt|ltd\.?|limited|llp|llc|l\.l\.c\.|gmbh|inc\.?|co\.?|company|& co\.?)\b/gi;

// Duplicate hint only: "Sri Herbs Pvt. Ltd." and "SRI HERBS" share a key; stored names are untouched.
export const companyMatchKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(COMPANY_SUFFIXES, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export const productMatchKey = (name: string, spec: string | undefined): string =>
  [name, spec ?? '']
    .join(' ')
    .toLowerCase()
    .replace(/[^a-z0-9%.]+/g, ' ')
    .trim();

const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const isValidGstin = (value: string): boolean => GSTIN_PATTERN.test(value.trim().toUpperCase());

export const isPlausibleEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
