export function nonblank(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length ? value : undefined;
}

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const midnight = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(midnight.valueOf()) &&
    midnight.toISOString().startsWith(value)
  );
}

export function utcDate(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  if (isCalendarDate(value)) return value;
  return utcRevision(value)?.slice(0, 10);
}

export function utcRevision(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const parts =
    /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,9}))?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
      value,
    );
  if (!parts || !isCalendarDate(parts[1])) return;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return;
  const iso = new Date(timestamp).toISOString();
  if (iso.length !== 24) return;
  const subMilliseconds = parts[2]?.slice(3).replace(/0+$/, "") ?? "";
  return `${iso.slice(0, -1)}${subMilliseconds}Z`;
}

export function cents(value: unknown): number | undefined {
  if (typeof value !== "number") return;
  const [units, fraction = ""] = String(value).split(".");
  if (!/^\d+$/.test(units) || !/^\d{0,2}$/.test(fraction)) return;
  const result = Number(units + fraction.padEnd(2, "0"));
  if (Number.isSafeInteger(result)) return result;
}

export function optional<K extends string, V>(
  key: K,
  value: V | undefined,
): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}
