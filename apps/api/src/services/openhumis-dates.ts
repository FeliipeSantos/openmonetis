import { createHash } from "node:crypto";

/**
 * How openhumis names and dates the months of a repetition. Must stay equal to derivedId,
 * ruleDates and addMonths in its src/lib/finance/openmonetis.ts.
 */
export function derivedId(text: string): string {
  const hex = createHash("sha256").update(`openmonetis|${text}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function monthsBetween(from: string, to: string): number {
  const index = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1;
  return index(to) - index(from);
}

/** The same day `months` later; a day the month lacks becomes its last day. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

const monthSteps: Record<string, number> = {
  monthly: 1,
  bimonthly: 2,
  quarterly: 3,
  semiannual: 6,
  annual: 12,
};

export type DatedRule = {
  anchorDate: string;
  startDate: string;
  endDate: string | null;
  recurrenceEndDate: string | null;
  dueDate: string | null;
  frequency: string;
};

/** `date` with the day of the rule's due date, how each month of a bill is dated. */
export function onDueDay(date: string, dueDate: string | null): string {
  if (!dueDate) return date;
  // January has every day, so moving from it cuts the day to the month's last one.
  const month = monthsBetween("2000-01-01", date);
  return addMonths(`2000-01-${dueDate.slice(8, 10)}`, month);
}

/** Dates a rule happens on up to `until` (inclusive). */
export function ruleDates(rule: DatedRule, until: string): string[] {
  const step = monthSteps[rule.frequency];
  const days = rule.frequency === "weekly" ? 7 : 14;
  const dates: string[] = [];
  for (let i = 0; ; i++) {
    const date = step ? addMonths(rule.anchorDate, i * step) : addDays(rule.anchorDate, i * days);
    if (date > until || (rule.endDate && date > rule.endDate)) return dates;
    if (rule.recurrenceEndDate && onDueDay(date, rule.dueDate) > rule.recurrenceEndDate)
      return dates;
    if (date >= rule.startDate) dates.push(date);
  }
}
