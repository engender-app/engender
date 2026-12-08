export function formatNumber(
  value: number,
  locale: string,
  options: Intl.NumberFormatOptions = {}
): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 20, ...options }).format(value);
}

/** `value` with exactly `places` decimals and the locale's mark: what
    toFixed(places) printed, minus the dot. No grouping, as toFixed has none. */
export function formatPlaces(value: number, places: number, locale: string): string {
  return formatNumber(value, locale, { minimumFractionDigits: places, maximumFractionDigits: places, useGrouping: false });
}

/** A stored amount as an amount field shows it: the locale's decimal mark, no
    grouping, as many places as it has. parseDecimal reads it back. */
export function formatAmountText(value: number, locale: string): string {
  return formatNumber(value, locale, { useGrouping: false });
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
