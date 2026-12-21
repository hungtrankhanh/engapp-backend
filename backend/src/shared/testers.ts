// The testers table (docs/ARCHITECTURE.md §5), behind a small interface so routes are tested
// with an in-memory store and both Lambdas share one set of rules.
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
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
}

/** What the admin list may show: never the hash or sign-in counters. */
export type TesterSummary = Pick<TesterProfile, "username" | "status" | "createdAt" | "lastUsedAt" | "dailyLimit" | "monthlyLimit">;

export interface TesterStore {
  create(username: string, passwordHash: string, now: Date): Promise<boolean>;
  list(): Promise<TesterSummary[]>;
  setStatus(username: string, status: TesterStatus): Promise<boolean>;
  resetPassword(username: string, passwordHash: string): Promise<boolean>;
  delete(username: string): Promise<boolean>;
  get(username: string): Promise<TesterProfile | undefined>;
  saveSignIn(username: string, failedSignIns: number, lockedUntil?: Date): Promise<boolean>;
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

    async list() {
      const testers: TesterSummary[] = [];
      let start: Record<string, unknown> | undefined;
      do {
        const page = await client.send(
          new ScanCommand({
            TableName: table,
            FilterExpression: "sk = :profile",
            ProjectionExpression: "username, #status, createdAt, lastUsedAt, dailyLimit, monthlyLimit",
            ExpressionAttributeNames: { "#status": "status" },
            ExpressionAttributeValues: { ":profile": "PROFILE" },
            ...(start ? { ExclusiveStartKey: start } : {}),
          }),
        );
        testers.push(...((page.Items ?? []) as TesterSummary[]));
        start = page.LastEvaluatedKey;
      } while (start !== undefined);
      return testers.sort((a, b) => a.username.localeCompare(b.username));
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
  };
}
