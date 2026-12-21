// Per-tester request limits (docs/ARCHITECTURE.md §5): counted per UTC day and month in items that
// expire by TTL. A tester's own limits, when set, win over the Terraform defaults.
import type { TesterProfile } from "./testers";

export interface Limits {
  daily: number;
  monthly: number;
}

export const maxLimit = 1_000_000;
const daySeconds = 86_400;

export function periodKeys(now: Date): { day: string; month: string; dayExpiresAt: number; monthExpiresAt: number } {
  const iso = now.toISOString(); // always UTC
  const seconds = Math.floor(now.getTime() / 1000);
  return {
    day: `DAY#${iso.slice(0, 10)}`,
    month: `MONTH#${iso.slice(0, 7)}`,
    dayExpiresAt: seconds + 40 * daySeconds,
    monthExpiresAt: seconds + 400 * daySeconds,
  };
}

export function limitsFor(profile: Pick<TesterProfile, "dailyLimit" | "monthlyLimit">, defaults: Limits): Limits {
  return { daily: profile.dailyLimit ?? defaults.daily, monthly: profile.monthlyLimit ?? defaults.monthly };
}

const isLimit = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= maxLimit;

export function parseLimits(body: unknown): Limits | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { daily, monthly } = body as Record<string, unknown>;
  return isLimit(daily) && isLimit(monthly) ? { daily, monthly } : undefined;
}

/** The Terraform defaults, as both Lambdas receive them. */
export function defaultLimits(env: Record<string, string | undefined> = process.env): Limits {
  return { daily: Number(env["DEFAULT_DAILY_LIMIT"] ?? 300), monthly: Number(env["DEFAULT_MONTHLY_LIMIT"] ?? 3000) };
}
