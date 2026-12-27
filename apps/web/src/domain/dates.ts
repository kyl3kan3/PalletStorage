/** Calendar-date arithmetic on "YYYY-MM-DD" strings. No time zones, no DST surprises. */
export type Day = string;

const parts = (d: Day) => d.split("-").map(Number) as [number, number, number];
const make = (y: number, m: number, d: number): Day =>
  `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function isDay(s: string): s is Day {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = parts(s);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);
}

/** Always counted from the original anchor, so Jan 31 gives Feb 28 and then Mar 31, not Mar 28. */
export function addMonths(anchor: Day, n: number): Day {
  const [y, m, d] = parts(anchor);
  const total = y * 12 + (m - 1) + n;
  const yy = Math.floor(total / 12);
  const mm = (total % 12) + 1;
  return make(yy, mm, Math.min(d, daysIn(yy, mm)));
}

export function addDays(d: Day, n: number): Day {
  const [y, m, dd] = parts(d);
  return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
}

export function daysBetween(a: Day, b: Day): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export const monthOf = (d: Day) => d.slice(0, 7);
export const monthStart = (d: Day): Day => `${d.slice(0, 7)}-01`;
export const monthEnd = (d: Day): Day => addDays(addMonths(monthStart(d), 1), -1);
export const dayOfMonth = (d: Day) => parts(d)[2];

export const dayIn = (tz: string, at: Date = new Date()): Day =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

export function workingDaysBetween(from: Day, to: Day): number {
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

export const showDay = (d: Day | null | undefined) =>
  d ? new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${d}T00:00:00Z`)) : "";
const timeFormatter = (tz: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// A chart formats consecutive points in one zone. Keep just that formatter, never a reading.
let lastTime: { zone: string; formatter: Intl.DateTimeFormat } | undefined;
export const showTime = (at: Date, tz: string) => {
  if (typeof tz !== "string") return timeFormatter(tz).format(at);
  if (lastTime?.zone !== tz) lastTime = { zone: tz, formatter: timeFormatter(tz) };
  return lastTime.formatter.format(at);
};
