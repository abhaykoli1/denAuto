import { describe, expect, it } from "vitest";
import { formatPaise, formatPaiseShort, paiseToInputValue, parseRupeesToPaise } from "../src/lib/money";
import { cleanNote, isValidPassword, normalizeName, normalizePhone, parseId } from "../src/lib/validation";

describe("parseRupeesToPaise — typed rupees to integer paise", () => {
  it.each([
    ["500", 50_000],
    ["500.5", 50_050],
    ["500.50", 50_050],
    ["0.05", 5],
    ["0.5", 50],
    ["₹1,250.75", 125_075],
    ["  200  ", 20_000],
    ["1,00,000", 10_000_000],
    ["0", 0],
  ])("%s → %i", (input, paise) => {
    expect(parseRupeesToPaise(input)).toBe(paise);
  });

  it("never loses a paisa to floating point", () => {
    // 0.1 + 0.2 style values that break with parseFloat * 100
    expect(parseRupeesToPaise("0.29")).toBe(29);
    expect(parseRupeesToPaise("1.15")).toBe(115);
    expect(parseRupeesToPaise("4.35")).toBe(435);
    expect(parseRupeesToPaise("1005.01")).toBe(100_501);
  });

  it.each(["", " ", "abc", "-5", "+5", "1.234", "1.", ".5", "1e3", "12 34", "1.2.3", "₹", "1234567890"])(
    "rejects %j",
    (input) => {
      expect(parseRupeesToPaise(input)).toBeNull();
    },
  );
});

describe("formatPaise", () => {
  it("prints rupees with two decimals and Indian grouping", () => {
    expect(formatPaise(0)).toBe("₹0.00");
    expect(formatPaise(5)).toBe("₹0.05");
    expect(formatPaise(333)).toBe("₹3.33");
    expect(formatPaise(125_000)).toBe("₹1,250.00");
    expect(formatPaise(10_000_000)).toBe("₹1,00,000.00");
    expect(formatPaise(1_234_567_89)).toBe("₹12,34,567.89");
  });

  it("shows signs when asked", () => {
    expect(formatPaise(50_000, { signed: true })).toBe("+₹500.00");
    expect(formatPaise(-8_000, { signed: true })).toBe("\u2212₹80.00");
    expect(formatPaise(-8_000)).toBe("\u2212₹80.00");
    expect(formatPaise(0, { signed: true })).toBe("₹0.00");
  });

  it("refuses fractional paise", () => {
    expect(() => formatPaise(10.5)).toThrow(RangeError);
  });

  it("round-trips with the parser", () => {
    for (const paise of [0, 1, 99, 100, 20_050, 9_999_999, 100_000_000]) {
      expect(parseRupeesToPaise(formatPaise(paise))).toBe(paise);
      expect(parseRupeesToPaise(paiseToInputValue(paise))).toBe(paise);
    }
  });
});

describe("short and input formats", () => {
  it("drop .00 but keep real decimals", () => {
    expect(formatPaiseShort(20_000)).toBe("₹200");
    expect(formatPaiseShort(20_050)).toBe("₹200.50");
    expect(paiseToInputValue(20_000)).toBe("200");
    expect(paiseToInputValue(20_050)).toBe("200.50");
  });
});

describe("member input validation", () => {
  it("normalises Indian mobile numbers", () => {
    expect(normalizePhone("9876543210")).toBe("9876543210");
    expect(normalizePhone("98765 43210")).toBe("9876543210");
    expect(normalizePhone("+91 98765-43210")).toBe("9876543210");
    expect(normalizePhone("919876543210")).toBe("9876543210");
    expect(normalizePhone("09876543210")).toBe("9876543210");
  });

  it("rejects anything that is not a 10-digit mobile number", () => {
    for (const bad of ["", "12345", "1234567890", "98765432100", "98765abcde", "+1 555 123 4567"]) {
      expect(normalizePhone(bad)).toBeNull();
    }
  });

  it("cleans names and enforces length", () => {
    expect(normalizeName("  Rahul   Sharma ")).toBe("Rahul Sharma");
    expect(normalizeName("A")).toBeNull();
    expect(normalizeName("x".repeat(61))).toBeNull();
    expect(normalizeName("<script>")).toBeNull();
  });

  it("checks password length", () => {
    expect(isValidPassword("1234567")).toBe(false);
    expect(isValidPassword("12345678")).toBe(true);
    expect(isValidPassword("x".repeat(129))).toBe(false);
  });

  it("parses ids strictly", () => {
    expect(parseId("42")).toBe(42);
    expect(parseId(7)).toBe(7);
    expect(parseId("0")).toBeNull();
    expect(parseId("4.2")).toBeNull();
    expect(parseId("1 OR 1=1")).toBeNull();
    expect(parseId(undefined)).toBeNull();
  });

  it("cleans notes", () => {
    expect(cleanNote("  UPI   ref 1234 ")).toBe("UPI ref 1234");
    expect(cleanNote("   ")).toBeNull();
    expect(cleanNote(undefined)).toBeNull();
    expect(cleanNote("x".repeat(500))?.length).toBe(120);
  });
});
