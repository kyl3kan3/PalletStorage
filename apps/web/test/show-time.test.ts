import { expect, test, vi } from "vitest";
import { showTime } from "../src/domain/dates";

test("formats each instant in the requested zone across clock changes and zone switches", () => {
  for (const zone of ["America/Chicago", "Asia/Kathmandu", "Australia/Lord_Howe", "America/Chicago"]) {
    const reference = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    });
    for (const date of ["2026-03-08T07:59Z", "2026-03-08T08:00Z", "2026-11-01T06:30Z", "2026-11-01T07:30Z"]) {
      const at = new Date(date);
      expect(showTime(at, zone)).toBe(reference.format(at));
    }
  }
  expect(() => showTime(new Date(0), "No/SuchZone")).toThrow(RangeError);
  expect(() => showTime(new Date(NaN), "UTC")).toThrow(RangeError);
});

test("reuses a formatter for a run of points and replaces it on a zone change", () => {
  const original = Intl.DateTimeFormat;
  const spy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locales, options) {
    return new original(locales, options);
  });
  try {
    for (let i = 0; i < 100; i++) showTime(new Date(i * 60_000), "Pacific/Auckland");
    expect(spy).toHaveBeenCalledTimes(1);
    showTime(new Date(0), "America/Chicago");
    showTime(new Date(0), "Pacific/Auckland");
    expect(spy).toHaveBeenCalledTimes(3);
  } finally {
    spy.mockRestore();
  }
});
