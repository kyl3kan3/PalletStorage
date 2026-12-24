import type { StorageBasis } from "@/db/schema";
import { addDays, addMonths, dayOfMonth, daysBetween, monthEnd, type Day } from "./dates";

export type StoragePeriod = {
  /** Date the charge is earned, and the date its rate is looked up on. */
  onDate: Day;
  start: Day;
  end: Day;
  qty: number;
};

/**
 * Every storage period one pallet has earned up to and including `through`.
 *
 *  anniversary  A full month on the day it arrives, then on the same day of each later month.
 *  split_month  Arrived on the 1st to 15th: full month. 16th on: half. Then a full month on each 1st.
 *  daily        Days in the building, posted when the month ends or the pallet leaves.
 *
 * A pallet that leaves on the day a new period would begin is not charged for that period.
 */
export function storagePeriods(p: {
  basis: StorageBasis;
  receivedOn: Day;
  shippedOn: Day | null;
  billFrom: Day;
  through: Day;
}): StoragePeriod[] {
  const { receivedOn, shippedOn, billFrom, through } = p;
  const out: StoragePeriod[] = [];
  const gone = (d: Day) => shippedOn !== null && shippedOn <= d;

  if (p.basis === "daily") {
    let start = receivedOn > billFrom ? receivedOn : billFrom;
    if (gone(start) && start !== receivedOn) return out;
    for (;;) {
      const month = monthEnd(start);
      const leftThisMonth = shippedOn !== null && shippedOn <= month;
      const lastNight = leftThisMonth ? addDays(shippedOn, -1) : month;
      const end = lastNight < start ? start : lastNight;
      const postOn = leftThisMonth ? shippedOn : month;
      if (postOn > through) return out;
      out.push({ onDate: postOn, start, end, qty: daysBetween(start, end) + 1 });
      if (leftThisMonth) return out;
      start = addDays(month, 1);
      if (gone(start)) return out;
    }
  }

  const add = (start: Day, end: Day, qty: number) => {
    if (start >= billFrom) out.push({ onDate: start, start, end, qty });
  };

  if (p.basis === "anniversary") {
    for (let n = 0; ; n++) {
      const start = addMonths(receivedOn, n);
      if (start > through || (n > 0 && gone(start))) return out;
      add(start, addDays(addMonths(receivedOn, n + 1), -1), 1);
    }
  }

  if (receivedOn > through) return out;
  add(receivedOn, monthEnd(receivedOn), dayOfMonth(receivedOn) <= 15 ? 1 : 0.5);
  for (let start = addDays(monthEnd(receivedOn), 1); start <= through && !gone(start); start = addMonths(start, 1)) {
    add(start, monthEnd(start), 1);
  }
  return out;
}

/** qty has at most two decimals, so work in hundredths and round once. */
export const amountFor = (qty: number, rateCents: number) => Math.round((Math.round(qty * 100) * rateCents) / 100);
