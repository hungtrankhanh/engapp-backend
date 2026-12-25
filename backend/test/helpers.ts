// Shared test helpers: a log sink that keeps parsed lines, and a fake Function URL event.
import type { FunctionUrlEvent } from "../src/shared/http";

export function logSink() {
  const lines: Record<string, unknown>[] = [];
  const raw: string[] = [];
  const write = (line: string) => {
    raw.push(line);
    lines.push(JSON.parse(line) as Record<string, unknown>);
  };
  return { lines, raw, write };
}

export function urlEvent(
  method: string,
  rawPath: string,
  headers: Record<string, string> = {},
  body?: string,
): FunctionUrlEvent {
  const [path = "", query] = rawPath.split("?", 2);
  return {
    rawPath: path,
    ...(query === undefined ? {} : { rawQueryString: query }),
    headers,
    ...(body === undefined ? {} : { body }),
    isBase64Encoded: false,
    requestContext: { http: { method } },
  };
}

export const lambdaId = "8f2c1e64-2d1b-4a55-9a51-6b1f0c3e7d10";

/** An in-memory TesterStore with the same rules as the DynamoDB one, for route tests. */
import type { TesterProfile, TesterStatus, TesterStore } from "../src/shared/testers";
import { periodKeys } from "../src/shared/limits";

export function memoryTesterStore() {
  const profiles = new Map<string, TesterProfile>();
  const usage = new Map<string, number>(); // "lan|DAY#2026-12-21" → requests
  const store: TesterStore = {
    async create(username, passwordHash, now) {
      if (profiles.has(username)) return false;
      profiles.set(username, {
        username,
        passwordHash,
        status: "active",
        tokenVersion: 1,
        failedSignIns: 0,
        createdAt: now.toISOString(),
      });
      return true;
    },
    async list(now) {
      const { day, month } = periodKeys(now);
      return [...profiles.values()]
        .sort((a, b) => a.username.localeCompare(b.username))
        .map(({ username, status, createdAt, lastUsedAt, dailyLimit, monthlyLimit, providers }) => ({
          username,
          status,
          createdAt,
          ...(lastUsedAt === undefined ? {} : { lastUsedAt }),
          ...(dailyLimit === undefined ? {} : { dailyLimit }),
          ...(monthlyLimit === undefined ? {} : { monthlyLimit }),
          ...(providers === undefined ? {} : { providers }),
          requestsToday: usage.get(`${username}|${day}`) ?? 0,
          requestsThisMonth: usage.get(`${username}|${month}`) ?? 0,
        }));
    },
    async setStatus(username, status: TesterStatus) {
      const profile = profiles.get(username);
      if (profile === undefined) return false;
      profile.status = status;
      return true;
    },
    async resetPassword(username, passwordHash) {
      const profile = profiles.get(username);
      if (profile === undefined) return false;
      profile.passwordHash = passwordHash;
      profile.tokenVersion += 1;
      profile.failedSignIns = 0;
      delete profile.lockedUntil;
      return true;
    },
    async delete(username) {
      if (!profiles.delete(username)) return false;
      for (const key of [...usage.keys()]) if (key.startsWith(`${username}|`)) usage.delete(key);
      return true;
    },
    async get(username) {
      const profile = profiles.get(username);
      return profile === undefined ? undefined : { ...profile };
    },
    async saveSignIn(username, failedSignIns, lockedUntil) {
      const profile = profiles.get(username);
      if (profile === undefined) return false;
      profile.failedSignIns = failedSignIns;
      if (lockedUntil === undefined) delete profile.lockedUntil;
      else profile.lockedUntil = lockedUntil.toISOString();
      return true;
    },
    // Checks and adds in one synchronous step, as the DynamoDB transaction does.
    async countRequest(username, now, limits) {
      const profile = profiles.get(username);
      if (profile === undefined) return "missing";
      const { day, month } = periodKeys(now);
      const today = usage.get(`${username}|${day}`) ?? 0;
      const thisMonth = usage.get(`${username}|${month}`) ?? 0;
      if (today >= limits.daily) return "daily";
      if (thisMonth >= limits.monthly) return "monthly";
      usage.set(`${username}|${day}`, today + 1);
      usage.set(`${username}|${month}`, thisMonth + 1);
      profile.lastUsedAt = now.toISOString();
      return "counted";
    },
    async setProviders(username, providers) {
      const profile = profiles.get(username);
      if (profile === undefined) return false;
      profile.providers = providers;
      return true;
    },
    async setLimits(username, limits) {
      const profile = profiles.get(username);
      if (profile === undefined) return false;
      profile.dailyLimit = limits.daily;
      profile.monthlyLimit = limits.monthly;
      return true;
    },
  };
  return { store, profiles, usage };
}

/** An in-memory KeyStore, for route tests. */
import type { KeyStore } from "../src/admin/keys";
import { providers, type Provider } from "../src/shared/providers";

export function memoryKeyStore(now = () => new Date("2026-12-21T09:00:00Z")) {
  const saved = new Map<Provider, { key: string; updatedAt: string }>();
  const store: KeyStore = {
    async save(provider, key) {
      saved.set(provider, { key, updatedAt: now().toISOString() });
    },
    async status() {
      return providers.map((provider) => {
        const entry = saved.get(provider);
        return entry === undefined ? { provider, set: false } : { provider, set: true, updatedAt: entry.updatedAt };
      });
    },
  };
  return { store, saved };
}

/** The models Terraform allows, and an in-memory ModelStore, for route tests. */
import type { AllowedModels, ModelChoices, ModelStore } from "../src/shared/models";

export const allowedModels: AllowedModels = {
  gemini: ["gemini-3.5-flash-lite", "gemini-3.8-flash"],
  claude: ["claude-haiku-5-5", "claude-sonnet-5-5"],
  openai: ["gpt-6-luna", "gpt-6.1-terra"],
};

export function memoryModelStore() {
  const choices: ModelChoices = {};
  const store: ModelStore = {
    read: async () => ({ ...choices }),
    async choose(provider, model) {
      if (model === undefined) delete choices[provider];
      else choices[provider] = model;
    },
  };
  return { store, choices };
}
