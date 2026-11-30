import { describe, expect, it } from "vitest";
import {
  findPageStarts,
  oneNoteTimestamp,
  parseOneNoteDate,
  parseOneNoteTime,
} from "./onenoteImport";

describe("parseOneNoteDate", () => {
  it.each([
    ["Sunday, October 18, 2026", { year: 2026, month: 9, day: 18 }],
    ["Wednesday, 10 December 2025", { year: 2025, month: 11, day: 10 }],
    ["Monday, December 29, 2025", { year: 2025, month: 11, day: 29 }],
    ["יום ראשון 30 מרץ 2025", { year: 2025, month: 2, day: 30 }],
    ["יום שלישי 16 יוני 2026", { year: 2026, month: 5, day: 16 }],
    ["יום רביעי 28 במאי 2025", { year: 2025, month: 4, day: 28 }],
    ["‏30 מרץ 2025‏", { year: 2025, month: 2, day: 30 }],
  ])("%s", (line, expected) => {
    expect(parseOneNoteDate(line)).toEqual(expected);
  });

  it.each([
    "שיתוף הקלטה/תיקייה עם קבוצה",
    "בשנת הלימודים 2026-2027",
    "30 2025",
    "Sunday",
    "",
  ])("not a date: %s", (line) => {
    expect(parseOneNoteDate(line)).toBeNull();
  });
});

describe("parseOneNoteTime", () => {
  it.each([
    ["12:03", { hours: 12, minutes: 3 }],
    ["8:39", { hours: 8, minutes: 39 }],
    ["11:04 AM", { hours: 11, minutes: 4 }],
    ["1:42 PM", { hours: 13, minutes: 42 }],
    ["12:15 AM", { hours: 0, minutes: 15 }],
    ["3:39 אחה״צ", { hours: 15, minutes: 39 }],
  ])("%s", (line, expected) => {
    expect(parseOneNoteTime(line)).toEqual(expected);
  });

  it.each(["25:00", "12:3", "שלב 2: 10", "10:30 בבוקר"])(
    "not a time: %s",
    (line) => {
      expect(parseOneNoteTime(line)).toBeNull();
    }
  );
});

describe("findPageStarts", () => {
  it("finds each title + date + time header", () => {
    const blocks = [
      "שיתוף הקלטה",
      "Sunday, October 18, 2026",
      "11:04 AM",
      "תוכן 1",
      "תוכן 2",
      "גישה להקלטות",
      "יום ראשון 30 מרץ 2025",
      "12:03",
      "תוכן 3",
    ];
    expect(findPageStarts(blocks)).toEqual([
      { titleIndex: 0, dateIndex: 1 },
      { titleIndex: 5, dateIndex: 6 },
    ]);
  });

  it("handles an untitled first page", () => {
    expect(findPageStarts(["Sunday, October 18, 2026", "11:04 AM", "x"])).toEqual([
      { titleIndex: null, dateIndex: 0 },
    ]);
  });

  it("ignores a date not followed by a time", () => {
    expect(findPageStarts(["כותרת", "יום ראשון 30 מרץ 2025", "טקסט"])).toEqual([]);
  });

  it("returns nothing for a normal Word file", () => {
    expect(findPageStarts(["פסקה", "עוד פסקה"])).toEqual([]);
  });
});

describe("oneNoteTimestamp", () => {
  it("combines date and time in local time", () => {
    const iso = oneNoteTimestamp("Monday, December 29, 2025", "1:42 PM");
    expect(iso).toBe(new Date(2025, 11, 29, 13, 42).toISOString());
  });

  it("is null when either line does not parse", () => {
    expect(oneNoteTimestamp("לא תאריך", "12:00")).toBeNull();
  });
});
