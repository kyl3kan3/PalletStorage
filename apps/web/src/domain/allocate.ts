import type { Day } from "./dates";

export type Lot = {
  contentId: string;
  itemId: string;
  lot: string;
  expiresOn: Day | null;
  receivedOn: Day;
  free: number;
};

/** First expired, first out. No date sorts last; ties go to the oldest receipt, then the smallest remainder. */
export function allocate(line: { itemId: string; lot: string; cases: number }, stock: readonly Lot[]) {
  const ranked = stock
    .filter((s) => s.free > 0 && s.itemId === line.itemId && (line.lot === "" || s.lot === line.lot))
    .sort((a, b) =>
      (a.expiresOn ?? "9999").localeCompare(b.expiresOn ?? "9999") ||
      a.receivedOn.localeCompare(b.receivedOn) || a.free - b.free || a.contentId.localeCompare(b.contentId));
  const takes: { contentId: string; cases: number }[] = [];
  let left = line.cases;
  for (const s of ranked) {
    if (left === 0) break;
    const cases = Math.min(left, s.free);
    takes.push({ contentId: s.contentId, cases });
    left -= cases;
  }
  return { takes, short: left };
}
