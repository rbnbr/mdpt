// Calendar days and times in a project's display time zone. Pure, shared by the CLI and the viewer.
// `zone` is an IANA name such as "Europe/Berlin"; undefined means the local time zone of the process or browser.

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const FORMATS = new Map<string, Intl.DateTimeFormat>();

/** True for a value that carries a time of day, false for a bare YYYY-MM-DD. */
export function hasTime(value: string | undefined): boolean {
  return Boolean(value && !DATE_ONLY.test(value));
}

/** Parses a stored date or timestamp; a bare date is that day's local midnight. */
export function parseTime(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(DATE_ONLY.test(value) ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Milliseconds of a stored value for sorting; unparsable values sort first. */
export function timeOf(value: string | undefined): number {
  return parseTime(value)?.getTime() ?? 0;
}

/** Accepts "local", an empty value or a valid IANA zone name; returns undefined for local time. */
export function validZone(zone: string | undefined): string | undefined {
  if (!zone || zone === "local") return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
}

/** Calendar fields of an instant in `zone`. */
export function partsIn(date: Date, zone?: string): { year: number; month: number; day: number; hour: number; minute: number } {
  if (!zone) return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate(), hour: date.getHours(), minute: date.getMinutes() };
  let format = FORMATS.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    });
    FORMATS.set(zone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(date).map((p) => [p.type, Number(p.value)]));
  return { year: parts.year!, month: parts.month!, day: parts.day!, hour: parts.hour!, minute: parts.minute! };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** YYYY-MM-DD of an instant in `zone`. */
export function dayIn(date: Date, zone?: string): string {
  const p = partsIn(date, zone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Calendar day of a stored value: a bare date as written, a timestamp in `zone`. */
export function dayOf(value: string | undefined, zone?: string): string | undefined {
  if (!value) return undefined;
  if (DATE_ONLY.test(value)) return value;
  const date = parseTime(value);
  return date ? dayIn(date, zone) : undefined;
}

/** "YYYY-MM-DD HH:MM" of a stored timestamp in `zone`; a bare date stays a date. */
export function stamp(value: string | undefined, zone?: string): string {
  if (!value) return "";
  const date = hasTime(value) ? parseTime(value) : undefined;
  if (!date) return value;
  const p = partsIn(date, zone);
  return `${dayIn(date, zone)} ${pad(p.hour)}:${pad(p.minute)}`;
}

/** The day after a YYYY-MM-DD, by calendar arithmetic (no time zone involved). */
export function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** True when a stored value lies at or after `date`: a timestamp exactly, a bare date by its day in `zone`. */
export function onOrAfter(value: string | undefined, date: Date, zone?: string): boolean {
  if (!value) return false;
  if (hasTime(value)) return timeOf(value) >= date.getTime();
  return value >= dayIn(date, zone);
}
