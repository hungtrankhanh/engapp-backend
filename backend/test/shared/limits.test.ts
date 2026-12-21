import { expect, test } from "vitest";
import { defaultLimits, limitsFor, parseLimits, periodKeys } from "../../src/shared/limits";

test("days and months are UTC, with usage expiring 40 and 400 days later", () => {
  const late = new Date("2026-12-31T23:59:59Z");
  expect(periodKeys(late)).toEqual({
    day: "DAY#2026-12-31",
    month: "MONTH#2026-12",
    dayExpiresAt: late.getTime() / 1000 + 40 * 86_400,
    monthExpiresAt: late.getTime() / 1000 + 400 * 86_400,
  });
  expect(periodKeys(new Date("2027-01-01T00:00:00Z"))).toMatchObject({ day: "DAY#2027-01-01", month: "MONTH#2027-01" });
});

test("a tester's own limits win over the defaults", () => {
  const defaults = { daily: 300, monthly: 3000 };
  expect(limitsFor({}, defaults)).toEqual(defaults);
  expect(limitsFor({ dailyLimit: 10 }, defaults)).toEqual({ daily: 10, monthly: 3000 });
  expect(limitsFor({ dailyLimit: 0, monthlyLimit: 5 }, defaults)).toEqual({ daily: 0, monthly: 5 });
});

test.each([
  [{ daily: 100, monthly: 1000 }, { daily: 100, monthly: 1000 }],
  [{ daily: 0, monthly: 0 }, { daily: 0, monthly: 0 }],
  [{ daily: 1.5, monthly: 10 }, undefined],
  [{ daily: -1, monthly: 10 }, undefined],
  [{ daily: 10, monthly: 1_000_001 }, undefined],
  [{ daily: "10", monthly: 10 }, undefined],
  [{ daily: 10 }, undefined],
  [undefined, undefined],
])("limits %j read as %j", (body, expected) => {
  expect(parseLimits(body)).toEqual(expected);
});

test("the defaults come from the environment, else 300 a day and 3,000 a month", () => {
  expect(defaultLimits({})).toEqual({ daily: 300, monthly: 3000 });
  expect(defaultLimits({ DEFAULT_DAILY_LIMIT: "50", DEFAULT_MONTHLY_LIMIT: "500" })).toEqual({ daily: 50, monthly: 500 });
});
