import { describe, expect, it } from "vitest";
import { parseMoney } from "@/domain/format";

describe("billing amount input", () => {
  it.each([
    ["12,50"], ["1,2,3"], ["1,23.45"], ["1,2345"], ["1234,567"], ["1,,234"], [",123"], ["12,"],
    ["$12,50"], ["12$50"], ["$12$"], ["$$12"], ["12.3,4"], ["1,234.567"], ["12 50"], ["$ 12"],
    ["-$-1"], ["1e3"], [""], ["."], ["123456789"], ["123,456,789.00"],
  ])("rejects %j instead of changing its meaning", (input) => {
    expect(parseMoney(input)).toBeNull();
  });

  it.each([
    ["0", 0], ["$0.00", 0], [" 12.50 ", 1250], ["$1,234.5", 123450], ["1,250", 125000],
    ["12345678.99", 1234567899], ["$12,345,678.99", 1234567899], ["0.01", 1],
    ["-18", -1800], ["-$1,250.01", -125001], ["$-12.5", -1250],
  ] as const)("keeps %j as %i cents", (input, cents) => {
    expect(parseMoney(input)).toBe(cents);
  });
});
