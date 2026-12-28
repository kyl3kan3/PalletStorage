import { expect, test } from "vitest";
import { groupLogReadings } from "../src/domain/log-groups";

const row = (roomId: string, ms: number) => ({ room: "Cold", reading: { roomId, takenAt: new Date(ms) } });

test("preserves first-seen room order, tied readings and duplicate rows without sorting the input", () => {
  const a = row("z", 0), b = row("a", 500), c = row("z", 0), d = row("a", -1);
  const { byRoom, lo, hi } = groupLogReadings(Object.freeze([a, b, c, a, d]));
  expect([...byRoom.keys()]).toEqual(["z", "a"]);
  expect(byRoom.get("z")).toEqual([a, c, a]);
  expect(byRoom.get("z")![1]).toBe(c);
  expect(byRoom.get("a")).toEqual([b, d]);
  expect([lo, hi]).toEqual([-1, 500]);
});

test("empty logs have no rooms or matching time range", () => {
  expect(groupLogReadings([])).toEqual({ byRoom: new Map(), lo: Infinity, hi: -Infinity });
});

test("reads each room ID once even with many rooms", () => {
  let lookups = 0;
  const rows = Array.from({ length: 200 }, (_, i) => ({
    reading: { get roomId() { lookups++; return String(i % 20); }, takenAt: new Date(i) },
  }));
  const { byRoom, lo, hi } = groupLogReadings(rows);
  expect([byRoom.size, lo, hi]).toEqual([20, 0, 199]);
  expect(lookups).toBe(rows.length);
});
