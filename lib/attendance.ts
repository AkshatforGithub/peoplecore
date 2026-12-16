/**
 * Turns raw clock events into work days. Pure, so the same events always give the same days.
 *
 * - a work day is the employee's local date of the clock-in (an overnight shift belongs to the day it started)
 * - an "out" closes the open "in" if it is within 16 hours; a stray "out" is ignored
 * - an "in" with no "out" is a missing punch: it counts as present but with no hours
 * - worked hours = time between in and out minus the shift break
 * - overtime = worked hours beyond the shift's length (minus break), in hundredths of an hour
 */

export type ClockEvent = { id?: number; kind: "in" | "out"; at: Date };
export type Shift = { id: string; start_time: string; end_time: string; break_minutes: number };
export type WorkDay = {
  work_date: string;
  in: string;
  out: string | null;
  worked_hours: number;
  overtime_hours: number;
  shift_id: string;
  missing_out: boolean;
  event_ids: number[];
};

const MAX_SHIFT_MS = 16 * 3_600_000;

export function localDate(at: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

export function localTime(at: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

const minutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

/** Scheduled length of a shift in hours, after the break; handles shifts past midnight. */
export function shiftHours(s: Shift): number {
  let span = minutes(s.end_time) - minutes(s.start_time);
  if (span <= 0) span += 24 * 60;
  return (span - s.break_minutes) / 60;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function pairEvents(events: ClockEvent[], tz: string, shiftFor: (workDate: string) => Shift): WorkDay[] {
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  const days: WorkDay[] = [];
  let open: ClockEvent | null = null;

  const close = (inEv: ClockEvent, outEv: ClockEvent | null) => {
    const work_date = localDate(inEv.at, tz);
    const shift = shiftFor(work_date);
    let worked = 0;
    if (outEv) worked = Math.max(0, (outEv.at.getTime() - inEv.at.getTime()) / 3_600_000 - shift.break_minutes / 60);
    days.push({
      work_date,
      in: inEv.at.toISOString(),
      out: outEv ? outEv.at.toISOString() : null,
      worked_hours: round2(worked),
      overtime_hours: round2(Math.max(0, worked - shiftHours(shift))),
      shift_id: shift.id,
      missing_out: !outEv,
      event_ids: [inEv.id, outEv?.id].filter((x): x is number => x !== undefined),
    });
  };

  for (const ev of sorted) {
    if (ev.kind === "in") {
      if (open) close(open, null);
      open = ev;
    } else if (open && ev.at.getTime() - open.at.getTime() <= MAX_SHIFT_MS) {
      close(open, ev);
      open = null;
    }
  }
  if (open) close(open, null);

  // two clock-ins on one local date (a split shift) merge into one day
  const merged = new Map<string, WorkDay>();
  for (const d of days) {
    const prev = merged.get(d.work_date);
    if (!prev) merged.set(d.work_date, d);
    else {
      const worked = round2(prev.worked_hours + d.worked_hours);
      merged.set(d.work_date, {
        ...prev,
        out: d.out ?? prev.out,
        worked_hours: worked,
        overtime_hours: round2(Math.max(0, worked - shiftHours(shiftFor(d.work_date)))),
        missing_out: prev.missing_out || d.missing_out,
        event_ids: [...prev.event_ids, ...d.event_ids],
      });
    }
  }
  return [...merged.values()];
}
