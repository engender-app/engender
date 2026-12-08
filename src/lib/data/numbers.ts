export function formatNumber(
  value: number,
  locale: string,
  options: Intl.NumberFormatOptions = {}
): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 20, ...options }).format(value);
}

/* One plain decimal as a person types it: digits with an optional comma or
   dot decimal mark and an optional sign. No grouping and no exponent, so
   "1,000.5" and "1e21" are refused rather than guessed at. */
const DECIMAL = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;

/** What a user typed into an amount field, as a number. Deliberately not
    parseAmount (cost.ts), which reads "1.500" as grouped money: a dose of
    1.5 typed "1.500" must stay 1.5. NaN NaN when it is not
    one plain finite number that survives storage (|value| above
    Number.MAX_SAFE_INTEGER is refused, not rounded). Reads a comma and a dot
    alike whatever the browser or app language is, which a number input
    cannot: it decides from the device language and drops the other mark.
    A blank is NaN too, so a caller that treats blank as "nothing typed"
    checks that first. */
export function parseDecimal(text: string | number | null | undefined): number {
  const value = typeof text === 'number' ? text : DECIMAL.test((text ?? '').trim()) ? Number((text as string).trim().replace(',', '.')) : NaN;
  return Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER ? value : NaN;
}
