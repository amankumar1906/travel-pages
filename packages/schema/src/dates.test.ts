import { describe, expect, it } from "vitest";
import {
  countDays,
  eachDate,
  formatDay,
  formatRange,
  isIsoDate,
  pluralDays,
} from "./dates.ts";

describe("isIsoDate", () => {
  it("accepts real calendar dates", () => {
    expect(isIsoDate("2027-05-15")).toBe(true);
    expect(isIsoDate("2028-02-29")).toBe(true);
  });

  it("rejects other shapes and dates that do not exist", () => {
    for (const value of ["2027-5-15", "15/05/2027", "2027-02-30", "2027-13-01", "2027-05-15T00:00:00Z", ""]) {
      expect(isIsoDate(value), value).toBe(false);
    }
  });
});

describe("date ranges", () => {
  it("counts both ends", () => {
    expect(countDays("2027-05-15", "2027-05-15")).toBe(1);
    expect(countDays("2027-05-15", "2027-05-16")).toBe(2);
    expect(countDays("2027-05-16", "2027-05-15")).toBe(0);
    expect(countDays("2027-05-15", "nope")).toBeNull();
  });

  it("lists every date in order across month and year ends", () => {
    expect(eachDate("2027-12-30", "2028-01-02")).toEqual([
      "2027-12-30",
      "2027-12-31",
      "2028-01-01",
      "2028-01-02",
    ]);
    expect(eachDate("2027-05-16", "2027-05-15")).toEqual([]);
  });

  it("does not drift across a daylight saving change", () => {
    expect(eachDate("2027-03-27", "2027-03-29")).toEqual([
      "2027-03-27",
      "2027-03-28",
      "2027-03-29",
    ]);
  });
});

describe("formatting", () => {
  it("names the weekday without shifting the date", () => {
    expect(formatDay("2027-05-15")).toBe("Sat 15 May");
  });

  it("writes a range once per year", () => {
    expect(formatRange("2027-05-15", "2027-05-16")).toBe(
      "Sat 15 May to Sun 16 May 2027",
    );
    expect(formatRange("2027-05-15", "2027-05-15")).toBe("Sat 15 May 2027");
    expect(formatRange("2027-12-31", "2028-01-01")).toBe(
      "Fri 31 Dec 2027 to Sat 1 Jan 2028",
    );
  });

  it("pluralises days", () => {
    expect(pluralDays(1)).toBe("1 day");
    expect(pluralDays(2)).toBe("2 days");
  });
});
