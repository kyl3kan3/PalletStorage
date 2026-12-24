import { describe, expect, it } from "vitest";
import { allocate } from "@/domain/allocate";
import { addMonths, dayIn, monthEnd, workingDaysBetween } from "@/domain/dates";
import { csv, parseCsv, parseMoney } from "@/domain/format";
import { amountFor, storagePeriods } from "@/domain/storage";
import { findSpells, isOut, parseTemp, showTemp } from "@/domain/temperature";

const run = (basis: "anniversary" | "split_month" | "daily", receivedOn: string, shippedOn: string | null, through: string, billFrom = receivedOn) =>
  storagePeriods({ basis, receivedOn, shippedOn, through, billFrom }).map((p) => [p.onDate, p.qty]);

describe("dates", () => {
  it("keeps the anchor day through short months", () => {
    expect([1, 2, 3].map((n) => addMonths("2026-01-31", n))).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
    expect(monthEnd("2028-02-03")).toBe("2028-02-29");
  });
  it("uses the warehouse's own day", () => {
    expect(dayIn("America/Chicago", new Date("2026-03-01T04:00:00Z"))).toBe("2026-02-28");
  });
  it("counts working days", () => {
    expect(workingDaysBetween("2026-12-18", "2026-12-21")).toBe(1); // Friday to Monday
  });
});

describe("storage periods", () => {
  it("anniversary: a month on arrival, then on the same date", () => {
    expect(run("anniversary", "2026-01-10", null, "2026-03-20")).toEqual([["2026-01-10", 1], ["2026-02-10", 1], ["2026-03-10", 1]]);
  });
  it("anniversary: leaving on the anniversary owes nothing for the new month; a day later does", () => {
    expect(run("anniversary", "2026-01-10", "2026-02-10", "2026-03-20")).toHaveLength(1);
    expect(run("anniversary", "2026-01-10", "2026-02-11", "2026-03-20")).toHaveLength(2);
  });
  it("in and out the same day still owes the first period", () => {
    for (const b of ["anniversary", "split_month", "daily"] as const) expect(run(b, "2026-01-10", "2026-01-10", "2026-02-20")).toEqual([["2026-01-10", 1]]);
  });
  it("split month: the 15th is a full month and the 16th is half", () => {
    expect(run("split_month", "2026-01-15", null, "2026-02-01")).toEqual([["2026-01-15", 1], ["2026-02-01", 1]]);
    expect(run("split_month", "2026-01-16", null, "2026-01-31")).toEqual([["2026-01-16", 0.5]]);
    expect(run("split_month", "2026-01-16", "2026-02-01", "2026-03-31")).toEqual([["2026-01-16", 0.5]]);
  });
  it("daily: posts at month end and at departure, counting nights in the building", () => {
    expect(run("daily", "2026-01-30", "2026-02-03", "2026-02-28")).toEqual([["2026-01-31", 2], ["2026-02-03", 2]]);
    expect(run("daily", "2026-01-30", null, "2026-02-10")).toEqual([["2026-01-31", 2]]);
    expect(run("daily", "2026-01-30", "2026-02-01", "2026-02-10")).toEqual([["2026-01-31", 2]]);
  });
  it("opening stock is not billed again for months before the switch", () => {
    expect(run("anniversary", "2025-06-20", null, "2026-03-25", "2026-03-01")).toEqual([["2026-03-20", 1]]);
    expect(run("daily", "2025-06-20", null, "2026-03-31", "2026-03-11")).toEqual([["2026-03-31", 21]]);
  });
  it("rounds money once", () => {
    expect(amountFor(0.5, 1995)).toBe(998);
    expect(amountFor(31, 62)).toBe(1922);
  });
});

describe("temperature", () => {
  const max0 = { minTenths: null, maxTenths: 0 };
  const r = (h: number, tenths: number) => ({ takenAt: new Date(Date.UTC(2026, 0, 1, h)), tenths, out: isOut(tenths, max0), ...max0 });
  it("groups a spell from first bad reading to next good one and keeps the worst", () => {
    const s = findSpells([r(1, -50), r(2, 30), r(3, 90), r(4, 20), r(5, -10), r(6, 10)]);
    expect(s.map((x) => [x.startedAt.getUTCHours(), x.endedAt?.getUTCHours() ?? null, x.peakTenths])).toEqual([[2, 5, 90], [6, null, 10]]);
  });
  it("treats too cold as out for a cooler, and the limit itself as in range", () => {
    const c = { minTenths: 330, maxTenths: 380 };
    expect([329, 330, 380, 381].map((t) => isOut(t, c))).toEqual([true, false, false, true]);
  });
  it("reads what people type", () => {
    expect(["-4", "\u22124.5", "35.2F", " 0 °F", "warm", "", "999"].map(parseTemp)).toEqual([-40, -45, 352, 0, null, null, null]);
    expect(showTemp(-45)).toBe("\u22124.5°F");
  });
});

describe("allocation", () => {
  const lot = (contentId: string, expiresOn: string | null, receivedOn: string, free: number, l = "") => ({ contentId, itemId: "i", lot: l, expiresOn, receivedOn, free });
  it("takes the earliest expiry first and undated stock last", () => {
    const { takes, short } = allocate({ itemId: "i", lot: "", cases: 70 }, [lot("none", null, "2025-01-01", 50), lot("late", "2027-01-01", "2025-01-01", 50), lot("soon", "2026-05-01", "2026-01-01", 50)]);
    expect(takes).toEqual([{ contentId: "soon", cases: 50 }, { contentId: "late", cases: 20 }]);
    expect(short).toBe(0);
  });
  it("respects a named lot and reports the shortage", () => {
    expect(allocate({ itemId: "i", lot: "B", cases: 9 }, [lot("a", null, "2026-01-01", 50, "A"), lot("b", null, "2026-01-01", 5, "B")])).toEqual({ takes: [{ contentId: "b", cases: 5 }], short: 4 });
  });
});

describe("text in and out", () => {
  it("round-trips awkward CSV and defuses formulas", () => {
    const rows = [["a,b", 'say "hi"', "two\nlines"], ["=1+1", "-4", ""]];
    expect(parseCsv(csv(rows))).toEqual([rows[0], ["'=1+1", "'-4", ""]]);
  });
  it("reads money strictly", () => {
    expect(["$1,234.5", "18", "0.555", "abc", ""].map(parseMoney)).toEqual([123450, 1800, null, null, null]);
  });
});
