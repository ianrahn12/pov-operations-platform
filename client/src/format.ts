export const number = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});
export const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});
const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const compactDollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});
const calendarDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function currency(cents: number | null, compact = false): string {
  return cents === null
    ? "Unknown"
    : (compact ? compactDollars : dollars).format(cents / 100);
}

export function date(
  value: string | null | undefined,
  fallback = "Not set",
): string {
  if (!value) return fallback;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? fallback
    : calendarDate.format(parsed);
}
