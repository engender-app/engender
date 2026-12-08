import { describe, expect, it } from 'vitest';
import { formatNumber, parseDecimal } from './numbers';

describe('localized numbers', () => {
  it('keeps one mood decimal in English and Polish', () => {
    expect(formatNumber(3.5, 'en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })).toBe('3.5');
    expect(formatNumber(3.5, 'pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })).toBe('3,5');
    expect(formatNumber(3, 'pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })).toBe('3,0');
  });
  it('formats fractional doses without adding precision', () => {
    expect(formatNumber(0.5, 'en-GB')).toBe('0.5');
    expect(formatNumber(0.5, 'pl-PL')).toBe('0,5');
    expect(formatNumber(0.125, 'pl-PL')).toBe('0,125');
  });
});

describe('parseDecimal', () => {
  it('reads a comma and a dot alike', () => {
    expect(parseDecimal('1,5')).toBe(1.5);
    expect(parseDecimal('1.5')).toBe(1.5);
    expect(parseDecimal(' 0,25 ')).toBe(0.25);
    expect(parseDecimal(',5')).toBe(0.5);
    expect(parseDecimal('12')).toBe(12);
    expect(parseDecimal(2.5)).toBe(2.5);
  });
  it('keeps zero and a typed sign', () => {
    expect(parseDecimal('0')).toBe(0);
    expect(parseDecimal('0,0')).toBe(0);
    expect(parseDecimal('-5')).toBe(-5);
  });
  it('is NaN for anything that is not one plain number', () => {
    for (const text of ['', ' ', 'abc', '1,5,5', '1.2.3', '1e3', '1,000.5', 'Infinity', '0x10', '--1', '1 2'])
      expect(parseDecimal(text), text).toBeNaN();
    expect(parseDecimal(null)).toBeNaN();
    expect(parseDecimal(undefined)).toBeNaN();
    expect(parseDecimal(NaN)).toBeNaN();
  });
  it('is NaN above Number.MAX_SAFE_INTEGER instead of becoming another number', () => {
    for (const text of ['1e21', '1e308', '9999999999999999999', '9007199254740992', '-9999999999999999999'])
      expect(parseDecimal(text), text).toBeNaN();
    expect(parseDecimal('9007199254740991')).toBe(9007199254740991);
  });
});
