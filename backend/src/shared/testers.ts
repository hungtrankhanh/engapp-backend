// The testers table (docs/ARCHITECTURE.md §5), behind a small interface so routes are tested
// with an in-memory store and both Lambdas share one set of rules.
import { DynamoDBClient, TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import { periodKeys, type Limits } from "./limits";
import type { Provider } from "./providers";
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

export type TesterStatus = "active" | "disabled";

/** The tester's PROFILE item (docs/ARCHITECTURE.md §5). */
export interface TesterProfile {
  username: string;
  passwordHash: string;
  status: TesterStatus;
  tokenVersion: number;
  failedSignIns: number;
  createdAt: string;
  lockedUntil?: string;
  lastUsedAt?: string;
  dailyLimit?: number;
  monthlyLimit?: number;
  /** The AIs the owner ticked (BE-12); absent = `defaultProviders`. */
  providers?: readonly Provider[];
}

/** What the admin list may show: never the hash or sign-in counters. */
export type TesterSummary = Pick<TesterProfile, "username" | "status" | "createdAt" | "lastUsedAt" | "dailyLimit" | "monthlyLimit" | "providers"> & {
  requestsToday: number;
  requestsThisMonth: number;
};

export type CountResult = "counted" | "daily" | "monthly" | "missing";

export interface TesterStore {
  create(username: string, passwordHash: string, now: Date): Promise<boolean>;
  list(now: Date): Promise<TesterSummary[]>;
  setStatus(username: string, status: TesterStatus): Promise<boolean>;
  resetPassword(username: string, passwordHash: string): Promise<boolean>;
  delete(username: string): Promise<boolean>;
  get(username: string): Promise<TesterProfile | undefined>;
  saveSignIn(username: string, failedSignIns: number, lockedUntil?: Date): Promise<boolean>;
  /** Adds one request to today and this month unless a limit is reached; all or nothing. */
  countRequest(username: string, now: Date, limits: Limits): Promise<CountResult>;
  setLimits(username: string, limits: Limits): Promise<boolean>;
  setProviders(username: string, providers: readonly Provider[]): Promise<boolean>;
}

export const validUsername = /^[a-z0-9_-]{3,32}$/;

const key = (username: string) => ({ pk: `TESTER#${username}`, sk: "PROFILE" });

function isConditionFailure(error: unknown): boolean {
  return error instanceof Error && error.name === "ConditionalCheckFailedException";
}

/** Runs a conditional write; false when the condition failed (the tester is missing or already exists). */
async function conditional(write: () => Promise<unknown>): Promise<boolean> {
  try {
    await write();
    return true;
  } catch (error) {
    if (isConditionFailure(error)) return false;
    throw error;
  }
}

export function dynamoTesterStore(
  table: string,
  client: DynamoDBDocumentClient = DynamoDBDocumentClient.from(new DynamoDBClient({})),
): TesterStore {
  const update = (username: string, expression: string, values: Record<string, unknown>, names?: Record<string, string>) =>
    conditional(() =>
      client.send(
        new UpdateCommand({
          TableName: table,
          Key: key(username),
          UpdateExpression: expression,
          ConditionExpression: "attribute_exists(pk)",
          ExpressionAttributeValues: values,
          ...(names ? { ExpressionAttributeNames: names } : {}),
        }),
      ),
    );

  return {
    create: (username, passwordHash, now) =>
      conditional(() =>
        client.send(
          new PutCommand({
            TableName: table,
            Item: {
              ...key(username),
              username,
              passwordHash,
              status: "active",
              tokenVersion: 1,
              failedSignIns: 0,
              createdAt: now.toISOString(),
            },
            ConditionExpression: "attribute_not_exists(pk)",
          }),
        ),
      ),

    // One scan reads the profiles with today's and this month's counts.
    async list(now) {
      const { day, month } = periodKeys(now);
      const profiles: Omit<TesterSummary, "requestsToday" | "requestsThisMonth">[] = [];
      const counts = new Map<string, number>(); // "TESTER#lan|DAY#…" → requests
      let start: Record<string, unknown> | undefined;
      do {
        const page = await client.send(
          new ScanCommand({
            TableName: table,
            FilterExpression: "sk IN (:profile, :day, :month)",
            ProjectionExpression: "pk, sk, username, #status, createdAt, lastUsedAt, dailyLimit, monthlyLimit, providers, requests",
            ExpressionAttributeNames: { "#status": "status" },
            ExpressionAttributeValues: { ":profile": "PROFILE", ":day": day, ":month": month },
            ...(start ? { ExclusiveStartKey: start } : {}),
          }),
        );
        for (const item of page.Items ?? []) {
          const { pk, sk, requests, ...profile } = item as Record<string, unknown>;
          if (sk === "PROFILE") profiles.push(profile as (typeof profiles)[number]);
          else counts.set(`${String(pk)}|${String(sk)}`, Number(requests ?? 0));
        }
        start = page.LastEvaluatedKey;
      } while (start !== undefined);
      return profiles
        .map((profile) => ({
          ...profile,
          requestsToday: counts.get(`TESTER#${profile.username}|${day}`) ?? 0,
          requestsThisMonth: counts.get(`TESTER#${profile.username}|${month}`) ?? 0,
        }))
        .sort((a, b) => a.username.localeCompare(b.username));
    },

    setStatus: (username, status) =>
      update(username, "SET #status = :status", { ":status": status }, { "#status": "status" }),

    // A new tokenVersion ends every token signed before the reset (BE-05).
    resetPassword: (username, passwordHash) =>
      update(username, "SET passwordHash = :hash, failedSignIns = :zero REMOVE lockedUntil ADD tokenVersion :one", {
        ":hash": passwordHash,
        ":zero": 0,
        ":one": 1,
      }),

    async delete(username) {
      const keys: Record<string, unknown>[] = [];
      let start: Record<string, unknown> | undefined;
      do {
        const page = await client.send(
          new QueryCommand({
            TableName: table,
            KeyConditionExpression: "pk = :pk",
            ExpressionAttributeValues: { ":pk": `TESTER#${username}` },
            ProjectionExpression: "pk, sk",
            ...(start ? { ExclusiveStartKey: start } : {}),
          }),
        );
        keys.push(...(page.Items ?? []));
        start = page.LastEvaluatedKey;
      } while (start !== undefined);
      if (keys.length === 0) return false;

      for (let i = 0; i < keys.length; i += 25) {
        let requests = keys.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } }));
        for (let attempt = 0; requests.length > 0; attempt += 1) {
          if (attempt === 5) throw new Error(`Could not delete every item of tester ${username}`);
          const result = await client.send(new BatchWriteCommand({ RequestItems: { [table]: requests } }));
          requests = (result.UnprocessedItems?.[table] ?? []) as typeof requests;
        }
      }
      return true;
    },

    async get(username) {
      const output = await client.send(new GetCommand({ TableName: table, Key: key(username), ConsistentRead: true }));
      return output.Item as TesterProfile | undefined;
    },

    saveSignIn: (username, failedSignIns, lockedUntil) =>
      lockedUntil === undefined
        ? update(username, "SET failedSignIns = :failures REMOVE lockedUntil", { ":failures": failedSignIns })
        : update(username, "SET failedSignIns = :failures, lockedUntil = :until", {
            ":failures": failedSignIns,
            ":until": lockedUntil.toISOString(),
          }),

    // Three updates in one transaction: today and this month go up by one only while both are under
    // their limits, and lastUsedAt is set. Two calls at the last free slot can't both pass.
    async countRequest(username, now, limits) {
      if (limits.daily <= 0) return "daily";
      if (limits.monthly <= 0) return "monthly";
      const { day, month, dayExpiresAt, monthExpiresAt } = periodKeys(now);
      const counter = (sk: string, limit: number, expires: number) => ({
        Update: {
          TableName: table,
          Key: { pk: `TESTER#${username}`, sk },
          UpdateExpression: "ADD requests :one SET expiresAt = :expires",
          ConditionExpression: "attribute_not_exists(requests) OR requests < :limit",
          ExpressionAttributeValues: { ":one": 1, ":limit": limit, ":expires": expires },
        },
      });
      const items = [
        counter(day, limits.daily, dayExpiresAt),
        counter(month, limits.monthly, monthExpiresAt),
        {
          Update: {
            TableName: table,
            Key: key(username),
            UpdateExpression: "SET lastUsedAt = :now",
            ConditionExpression: "attribute_exists(pk)",
            ExpressionAttributeValues: { ":now": now.toISOString() },
          },
        },
      ];
      for (let attempt = 1; ; attempt += 1) {
        try {
          await client.send(new TransactWriteCommand({ TransactItems: items }));
          return "counted";
        } catch (error) {
          if (!(error instanceof TransactionCanceledException)) throw error;
          const codes = (error.CancellationReasons ?? []).map((reason) => reason.Code);
          if (codes[0] === "ConditionalCheckFailed") return "daily";
          if (codes[1] === "ConditionalCheckFailed") return "monthly";
          if (codes[2] === "ConditionalCheckFailed") return "missing";
          if (!codes.includes("TransactionConflict") || attempt === 3) throw error;
        }
      }
    },

    setProviders: (username, providers) => update(username, "SET providers = :providers", { ":providers": providers }),

    setLimits: (username, limits) =>
      update(username, "SET dailyLimit = :daily, monthlyLimit = :monthly", { ":daily": limits.daily, ":monthly": limits.monthly }),
  };
}
