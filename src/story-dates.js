// The dates and times a story's frontmatter gives, read and checked: real
// YYYY-MM-DD days, days of the story.md `calendar`, and clock or named times.
import { DEFAULT_HOURS_PER_DAY, MAX_HOURS_PER_DAY, calendarShaped, dayHours, dayLengthKnown, parseCalendarDate } from "./calendar.js";

// The minute each named time starts at. The minutes below are for a 24-hour
// day; a story calendar's longer or shorter day (its `hours-per-day`) scales
// them, so each named time keeps its share of the day.
const TIME_RANKS = new Map([
  ["dawn", 300],
  ["morning", 420],
  ["midday", 720],
  ["afternoon", 900],
  ["evening", 1140],
  ["night", 1380]
]);

// A minute of a 24-hour day, moved to the same share of an `hours`-hour day.
export function dayMinute(minute, hours) {
  return Math.round(minute * hours / DEFAULT_HOURS_PER_DAY);
}

// The last minute of an `hours`-hour day: 23:59 for 24.
export function lastClockTime(hours) {
  return `${String(hours - 1).padStart(2, "0")}:59`;
}

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

// The one check of a story date. `deadline`, `publication-date`, and
// progress sessions must be a real YYYY-MM-DD day. A chapter or scene `date`
// passes `freeText`: a value shaped like YYYY-MM-DD must still be a real day
// (2024-13-45 and 2023-02-29 are errors), but other text is left to story
// continuity, which warns about it as malformed-date. A chapter or scene
// date also passes the story.md `calendar`, when the book has one: then a
// value that starts with a digit or a weekday must be a day of that
// calendar, and other text is free text as before.
export function storyDateError(value, { freeText = false, calendar = null } = {}) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return "";
  }
  if (calendar) {
    if (calendar.invalid) {
      return freeText ? "" : "date cannot be read until the story.md calendar is fixed (see story validate)";
    }
    if (freeText && !calendarShaped(value, calendar)) {
      return "";
    }
    const parsed = parseCalendarDate(value, calendar);
    return parsed.problem ? `date ${String(value).trim()} is not a day of the story calendar: ${parsed.problem}` : "";
  }
  if (freeText && !DATE_SHAPE.test(String(value).trim())) {
    return "";
  }
  if (!parseClockDate(String(value))) {
    return `date must be a real YYYY-MM-DD calendar day, got ${value}`;
  }
  return "";
}

// A chapter or scene date as `{ text, days }`, read under the story.md
// calendar when the book has one and as YYYY-MM-DD otherwise, or undefined
// when it is not a date. An invalid calendar reads no dates.
export function parseStoryDate(value, calendar = null) {
  if (!calendar) {
    return parseClockDate(value);
  }
  if (calendar.invalid) {
    return undefined;
  }
  const parsed = parseCalendarDate(value, calendar);
  return parsed.problem ? undefined : parsed;
}

// A chapter or scene `time`, read on the story.md calendar's day when the
// book has one. While its `hours-per-day` cannot be read, an `HH:MM` time
// cannot be checked, so only a named time passes.
export function storyTimeError(value, { calendar = null } = {}) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return "";
  }
  const text = String(value);
  if (!dayLengthKnown(calendar) && parseClockTime(text, MAX_HOURS_PER_DAY) !== undefined && !TIME_RANKS.has(text.trim().toLowerCase())) {
    return "time cannot be read until the story.md calendar's hours-per-day is fixed (see story validate)";
  }
  const hours = dayHours(calendar);
  if (parseClockTime(text, hours) === undefined) {
    const clock = hours === DEFAULT_HOURS_PER_DAY ? "HH:MM" : `HH:MM from 00:00 to ${lastClockTime(hours)} (the story calendar's ${hours}-hour day)`;
    return `time must be ${clock} or a named part of day (dawn, morning, midday, afternoon, evening, night), got ${value}`;
  }
  return "";
}

export function parseClockDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) {
    return undefined;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // Date.UTC maps years 0-99 to 1900-1999, so set the full year explicitly.
  const date = new Date(Date.UTC(2000, month - 1, day));
  date.setUTCFullYear(year, month - 1, day);
  const days = date.getTime() / 86400000;
  const roundtrip = new Date(days * 86400000);
  if (roundtrip.getUTCFullYear() !== year || roundtrip.getUTCMonth() !== month - 1 || roundtrip.getUTCDate() !== day) {
    return undefined;
  }
  return { text: value.trim(), days };
}

// The minute of the day a `time` names, on a day of `dayLength` hours (the
// story calendar's `hours-per-day`), or undefined when it names none.
export function parseClockTime(value, dayLength = DEFAULT_HOURS_PER_DAY) {
  const text = value.trim().toLowerCase();
  if (text === "") {
    return undefined;
  }
  const named = TIME_RANKS.get(text);
  if (named !== undefined) {
    return dayMinute(named, dayLength);
  }
  const match = /^(\d{2}):(\d{2})$/.exec(text);
  if (!match) {
    return undefined;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours >= dayLength || minutes > 59) {
    return undefined;
  }
  return hours * 60 + minutes;
}
