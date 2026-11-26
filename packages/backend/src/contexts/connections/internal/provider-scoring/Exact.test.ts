import { describe, expect, it } from "vitest";

import {
  addExact,
  clampExact,
  compareExact,
  divideByInteger,
  exactFromInteger,
  exactToUnits,
  multiplyExact,
  parseExact,
} from "./Exact.ts";

describe("exact decimals", () => {
  it("adds without floating-point drift", () => {
    expect(addExact(parseExact("0.1"), parseExact("0.2"))).toEqual(parseExact("0.3"));
    expect(addExact(parseExact("0.04"), parseExact("0.1"))).toEqual(parseExact("0.14"));
  });

  it("multiplies whole stat values by decimal modifiers exactly", () => {
    expect(multiplyExact(exactFromInteger(253n), parseExact("0.04"))).toEqual(parseExact("10.12"));
    expect(multiplyExact(exactFromInteger(-1n), parseExact("0.1"))).toEqual(parseExact("-0.1"));
    expect(multiplyExact(exactFromInteger(100n), parseExact("0.07"))).toEqual(parseExact("7"));
  });

  it("compares values that only differ beyond a float's precision", () => {
    expect(compareExact(parseExact("0.3"), addExact(parseExact("0.1"), parseExact("0.2")))).toBe(0);
    expect(compareExact(parseExact("0.04"), parseExact("0.0401"))).toBe(-1);
    expect(compareExact(parseExact("-2"), parseExact("-1.99"))).toBe(-1);
  });

  it("converts to a declared scale with exact arithmetic", () => {
    expect(exactToUnits(parseExact("17.02"), 2)).toBe(1702n);
    expect(exactToUnits(parseExact("17.02"), 0)).toBe(17n);
    expect(exactToUnits(parseExact("17.5"), 0)).toBe(18n);
    expect(exactToUnits(parseExact("-17.5"), 0)).toBe(-18n);
    expect(exactToUnits(parseExact("7"), 3)).toBe(7000n);
  });

  it("clamps to an inclusive interval", () => {
    expect(clampExact(parseExact("5"), parseExact("-4"), parseExact("4"))).toEqual(parseExact("4"));
    expect(clampExact(parseExact("-5"), parseExact("-4"), parseExact("4"))).toEqual(
      parseExact("-4"),
    );
    expect(clampExact(parseExact("2"), parseExact("-4"), parseExact("4"))).toEqual(parseExact("2"));
  });

  it("rejects text that is not a plain decimal", () => {
    expect(() => parseExact("")).toThrow(/plain decimal/u);
    expect(() => parseExact("1e5")).toThrow(/plain decimal/u);
    expect(() => parseExact(".5")).toThrow(/plain decimal/u);
    expect(() => parseExact("1.")).toThrow(/plain decimal/u);
    expect(() => parseExact(" 1")).toThrow(/plain decimal/u);
    expect(() => parseExact("1,5")).toThrow(/plain decimal/u);
  });

  it("divides exact values with positive and negative divisors rounding half away from zero", () => {
    expect(divideByInteger(parseExact("5"), 2n, 0)).toEqual(parseExact("3"));
    expect(divideByInteger(parseExact("5"), -2n, 0)).toEqual(parseExact("-3"));
    expect(divideByInteger(parseExact("-5"), -2n, 0)).toEqual(parseExact("3"));
    expect(divideByInteger(parseExact("1"), -2n, 0)).toEqual(parseExact("-1"));
    expect(divideByInteger(parseExact("1"), -2n, 1)).toEqual(parseExact("-0.5"));
    expect(() => divideByInteger(parseExact("1"), 0n, 0)).toThrow(/zero/u);
  });
});
