/** Date helpers on plain YYYY-MM-DD strings, done in UTC so the server time zone never shifts a day. */

const DAY = 86_400_000;

export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && toDate(s) === s;

function toDate(s: string) {
  return new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10);
}

export function addDays(day: string, n: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
}

export function isWeekend(day: string) {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6;
}

/** Every date from start to end, both included. */
export function eachDay(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Working days (Mon-Fri, not a holiday) from start to end, both included. */
export function workingDays(start: string, end: string, holidays: Set<string>): string[] {
  return eachDay(start, end).filter((d) => !isWeekend(d) && !holidays.has(d));
}

export function lastDayOfMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}
