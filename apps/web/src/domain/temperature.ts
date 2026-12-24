export type Limits = { minTenths: number | null; maxTenths: number | null };
export type Reading = { takenAt: Date; tenths: number; out: boolean };
export type Spell = { startedAt: Date; lastOutAt: Date; endedAt: Date | null; peakTenths: number };

export const isOut = (tenths: number, l: Limits) =>
  (l.minTenths !== null && tenths < l.minTenths) || (l.maxTenths !== null && tenths > l.maxTenths);

/** How far outside the limits, used to pick the worst reading of a spell. */
const excess = (tenths: number, l: Limits) =>
  Math.max(l.maxTenths !== null ? tenths - l.maxTenths : -Infinity, l.minTenths !== null ? l.minTenths - tenths : -Infinity);

/**
 * Group readings (one probe, oldest first) into out-of-range spells. A spell runs from its first
 * out-of-range reading to the next good one, because nobody can vouch for the time in between.
 */
export function findSpells(readings: readonly (Reading & Limits)[]): Spell[] {
  const spells: Spell[] = [];
  let open: (Spell & { worst: number }) | null = null;
  for (const r of readings) {
    if (r.out) {
      const x = excess(r.tenths, r);
      if (!open) {
        open = { startedAt: r.takenAt, lastOutAt: r.takenAt, endedAt: null, peakTenths: r.tenths, worst: x };
        spells.push(open);
      } else {
        open.lastOutAt = r.takenAt;
        if (x > open.worst) { open.worst = x; open.peakTenths = r.tenths; }
      }
    } else if (open) {
      open.endedAt = r.takenAt;
      open = null;
    }
  }
  return spells.map(({ startedAt, lastOutAt, endedAt, peakTenths }) => ({ startedAt, lastOutAt, endedAt, peakTenths }));
}

export const needsWriteUp = (s: { startedAt: Date; endedAt: Date | null; writtenAt: Date | null }, graceMinutes: number, now: Date) =>
  s.writtenAt === null && (s.endedAt ?? now).getTime() - s.startedAt.getTime() >= graceMinutes * 60_000;

export const showTemp = (tenths: number | null | undefined) =>
  tenths === null || tenths === undefined ? "" : `${(tenths / 10).toFixed(tenths % 10 === 0 ? 0 : 1).replace("-", "\u2212")}°F`;

export function showLimits(l: Limits): string {
  if (l.minTenths !== null && l.maxTenths !== null) return `${showTemp(l.minTenths)} to ${showTemp(l.maxTenths)}`;
  if (l.maxTenths !== null) return `${showTemp(l.maxTenths)} or below`;
  return `${showTemp(l.minTenths)} or above`;
}

/** "-4", "−4.5", "35.2F" to tenths. Null when it is not a believable reading. */
export function parseTemp(input: string): number | null {
  const s = input.trim().replace(/[\u2212\u2013]/g, "-").replace(/\s*°?\s*[fF]?$/, "");
  if (!/^-?\d{1,3}(\.\d+)?$/.test(s)) return null;
  const t = Math.round(Number(s) * 10);
  return t >= -1000 && t <= 1500 ? t : null;
}

export const PRODUCT = { no_effect: "Product not affected", held: "Product on hold", destroyed: "Product destroyed" } as const;
