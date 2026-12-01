import { describe, expect, test } from "bun:test";
import { relativeTime } from "./relativeTime";

const now = Date.parse("2026-12-01T12:00:00Z");
const ago = (ms: number) => new Date(now - ms).toISOString();
const MIN = 60_000;

describe("relativeTime", () => {
  test("invalid string returns empty", () => {
    expect(relativeTime("not a date", now)).toBe("");
  });

  test("empty or missing timestamp returns empty", () => {
    expect(relativeTime("", now)).toBe("");
    expect(relativeTime(undefined, now)).toBe("");
    expect(relativeTime(null, now)).toBe("");
  });

  test("slightly future time shows Just now", () => {
    expect(relativeTime(ago(-30_000), now)).toBe("Just now");
    expect(relativeTime(ago(-5 * MIN), now)).toBe("Just now");
  });

  test("under a minute shows Just now", () => {
    expect(relativeTime(ago(0), now)).toBe("Just now");
    expect(relativeTime(ago(59_000), now)).toBe("Just now");
  });

  test("minutes", () => {
    expect(relativeTime(ago(MIN), now)).toBe("1m ago");
    expect(relativeTime(ago(59 * MIN), now)).toBe("59m ago");
  });

  test("hours", () => {
    expect(relativeTime(ago(60 * MIN), now)).toBe("1h ago");
    expect(relativeTime(ago(23 * 60 * MIN + 59 * MIN), now)).toBe("23h ago");
  });

  test("days", () => {
    expect(relativeTime(ago(1440 * MIN), now)).toBe("1d ago");
    expect(relativeTime(ago(10 * 1440 * MIN), now)).toBe("10d ago");
  });
});
