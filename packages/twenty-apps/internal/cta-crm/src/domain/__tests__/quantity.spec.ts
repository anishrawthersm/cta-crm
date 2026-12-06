import { describe, expect, it } from 'vitest';

import { extractQuantityFromText, normaliseQuantityToKg, parseQuantityUnit } from '../quantity';

describe('quantity normalisation', () => {
  it('converts every supported unit to kg', () => {
    expect(normaliseQuantityToKg(500, 'KG')).toBe(500);
    expect(normaliseQuantityToKg(250, 'G')).toBe(0.25);
    expect(normaliseQuantityToKg(2, 'MT')).toBe(2000);
    expect(normaliseQuantityToKg(3, 'QUINTAL')).toBe(300);
    expect(normaliseQuantityToKg(100, 'LB')).toBe(45.359);
  });

  it('returns nothing for unstated, missing or non-positive quantities', () => {
    expect(normaliseQuantityToKg(500, 'UNSTATED')).toBeUndefined();
    expect(normaliseQuantityToKg(undefined, 'KG')).toBeUndefined();
    expect(normaliseQuantityToKg(0, 'KG')).toBeUndefined();
    expect(normaliseQuantityToKg(-5, 'KG')).toBeUndefined();
  });

  it('reads trade spellings of units, treating ton as metric tonne', () => {
    expect(parseQuantityUnit('Kgs')).toBe('KG');
    expect(parseQuantityUnit('tons')).toBe('MT');
    expect(parseQuantityUnit('Metric Tonnes')).toBe('MT');
    expect(parseQuantityUnit('qtl')).toBe('QUINTAL');
    expect(parseQuantityUnit('litres')).toBeUndefined();
  });

  it('extracts the first quantity from enquiry text', () => {
    expect(extractQuantityFromText('Need 1,500 kgs of Bacopa extract 20%')).toEqual({
      quantity: 1500,
      unit: 'KG',
      quantityKg: 1500,
    });
    expect(extractQuantityFromText('Please quote 2 MT Ashwagandha root powder')?.quantityKg).toBe(2000);
    expect(extractQuantityFromText('Send your best price for moringa')).toBeUndefined();
  });
});
