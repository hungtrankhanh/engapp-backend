import { ConditionalCheckFailedException, TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  TransactWriteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, test } from "vitest";
import { dynamoTesterStore } from "../../src/shared/testers";

const ddb = mockClient(DynamoDBDocumentClient);
const store = () => dynamoTesterStore("engapp-testers", DynamoDBDocumentClient.from({} as never));
const conditionFailed = () => new ConditionalCheckFailedException({ message: "failed", $metadata: {} });

beforeEach(() => ddb.reset());

describe("DynamoDB tester store", () => {
  test("create writes the profile only if the username is new", async () => {
    ddb.on(PutCommand).resolvesOnce({}).rejectsOnce(conditionFailed());
    const now = new Date("2026-12-21T09:00:00Z");

    expect(await store().create("lan", "scrypt$hash", now)).toBe(true);
    expect(await store().create("lan", "scrypt$other", now)).toBe(false);

    const input = ddb.commandCalls(PutCommand)[0]!.args[0].input;
    expect(input).toMatchObject({
      TableName: "engapp-testers",
      ConditionExpression: "attribute_not_exists(pk)",
      Item: {
        pk: "TESTER#lan",
        sk: "PROFILE",
        username: "lan",
        passwordHash: "scrypt$hash",
        status: "active",
        tokenVersion: 1,
        failedSignIns: 0,
        createdAt: "2026-12-21T09:00:00.000Z",
      },
    });
  });

  test("setProviders stores the ticks", async () => {
    ddb.on(UpdateCommand).resolvesOnce({}).rejectsOnce(conditionFailed());

    expect(await store().setProviders("lan", ["claude", "openai"])).toBe(true);
    expect(await store().setProviders("nobody", [])).toBe(false);
    expect(ddb.commandCalls(UpdateCommand)[0]!.args[0].input).toMatchObject({
      Key: { pk: "TESTER#lan", sk: "PROFILE" },
      UpdateExpression: "SET providers = :providers",
      ConditionExpression: "attribute_exists(pk)",
      ExpressionAttributeValues: { ":providers": ["claude", "openai"] },
    });
  });

  test("list reads the ticks", async () => {
    ddb.on(ScanCommand).resolves({ Items: [{ pk: "TESTER#lan", sk: "PROFILE", username: "lan", status: "active", createdAt: "a", providers: ["claude"] }] });

    expect((await store().list(new Date("2026-12-21T09:00:00Z")))[0]!.providers).toEqual(["claude"]);
    expect(ddb.commandCalls(ScanCommand)[0]!.args[0].input.ProjectionExpression).toContain("providers");
  });

  test("list returns profiles with today's and this month's requests, without hashes, across pages", async () => {
    ddb
      .on(ScanCommand)
      .resolvesOnce({
        Items: [
          { pk: "TESTER#minh", sk: "PROFILE", username: "minh", status: "active", createdAt: "b" },
          { pk: "TESTER#lan", sk: "DAY#2026-12-21", requests: 4 },
        ],
        LastEvaluatedKey: { pk: "x" },
      })
      .resolvesOnce({
        Items: [
          { pk: "TESTER#lan", sk: "PROFILE", username: "lan", status: "disabled", createdAt: "a", dailyLimit: 50 },
          { pk: "TESTER#lan", sk: "MONTH#2026-12", requests: 40 },
        ],
      });

    expect(await store().list(new Date("2026-12-21T23:59:59Z"))).toEqual([
      { username: "lan", status: "disabled", createdAt: "a", dailyLimit: 50, requestsToday: 4, requestsThisMonth: 40 },
      { username: "minh", status: "active", createdAt: "b", requestsToday: 0, requestsThisMonth: 0 },
    ]);
    const calls = ddb.commandCalls(ScanCommand);
    expect(calls[0]!.args[0].input.FilterExpression).toBe("sk IN (:profile, :day, :month)");
    expect(calls[0]!.args[0].input.ExpressionAttributeValues).toEqual({ ":profile": "PROFILE", ":day": "DAY#2026-12-21", ":month": "MONTH#2026-12" });
    expect(calls[0]!.args[0].input.ProjectionExpression).not.toContain("passwordHash");
    expect(calls[1]!.args[0].input.ExclusiveStartKey).toEqual({ pk: "x" });
  });

  test("set status updates an existing tester only", async () => {
    ddb.on(UpdateCommand).resolves({});
    expect(await store().setStatus("lan", "disabled")).toBe(true);
    expect(ddb.commandCalls(UpdateCommand)[0]!.args[0].input).toMatchObject({
      Key: { pk: "TESTER#lan", sk: "PROFILE" },
      ConditionExpression: "attribute_exists(pk)",
      ExpressionAttributeValues: { ":status": "disabled" },
    });
  });

  test("reset stores the new hash, bumps tokenVersion and clears the lock", async () => {
    ddb.on(UpdateCommand).resolves({});
    expect(await store().resetPassword("lan", "scrypt$new")).toBe(true);
    const input = ddb.commandCalls(UpdateCommand)[0]!.args[0].input;
    expect(input.UpdateExpression).toContain("passwordHash = :hash");
    expect(input.UpdateExpression).toContain("ADD tokenVersion :one");
    expect(input.UpdateExpression).toContain("REMOVE lockedUntil");
    expect(input.ExpressionAttributeValues).toMatchObject({ ":hash": "scrypt$new", ":one": 1, ":zero": 0 });
    expect(input.ConditionExpression).toBe("attribute_exists(pk)");
  });

  test("delete removes the profile and every usage item", async () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ pk: "TESTER#lan", sk: i === 0 ? "PROFILE" : `DAY#${i}` }));
    ddb
      .on(QueryCommand)
      .resolvesOnce({ Items: items.slice(0, 20), LastEvaluatedKey: { pk: "TESTER#lan", sk: "x" } })
      .resolvesOnce({ Items: items.slice(20) });
    ddb.on(BatchWriteCommand).resolves({});

    expect(await store().delete("lan")).toBe(true);
    const batches = ddb.commandCalls(BatchWriteCommand).map((c) => c.args[0].input.RequestItems!["engapp-testers"]!);
    expect(batches.map((b) => b.length)).toEqual([25, 5]);
    expect(batches.flat().map((r) => r.DeleteRequest!.Key)).toEqual(items);
  });

  test("delete retries items DynamoDB didn't process", async () => {
    ddb.on(QueryCommand).resolves({ Items: [{ pk: "TESTER#lan", sk: "PROFILE" }] });
    const key = { pk: "TESTER#lan", sk: "PROFILE" };
    ddb
      .on(BatchWriteCommand)
      .resolvesOnce({ UnprocessedItems: { "engapp-testers": [{ DeleteRequest: { Key: key } }] } })
      .resolvesOnce({});
    expect(await store().delete("lan")).toBe(true);
    expect(ddb.commandCalls(BatchWriteCommand)).toHaveLength(2);
  });

  test("status, reset and delete report a missing tester", async () => {
    ddb.on(UpdateCommand).rejects(conditionFailed());
    ddb.on(QueryCommand).resolves({ Items: [] });
    expect(await store().setStatus("nobody", "active")).toBe(false);
    expect(await store().resetPassword("nobody", "scrypt$x")).toBe(false);
    expect(await store().delete("nobody")).toBe(false);
    expect(ddb.commandCalls(BatchWriteCommand)).toHaveLength(0);
  });

  test("get reads the profile with a consistent read, or nothing", async () => {
    ddb.on(GetCommand).resolvesOnce({ Item: { pk: "TESTER#lan", sk: "PROFILE", username: "lan", status: "active" } }).resolvesOnce({});

    expect(await store().get("lan")).toMatchObject({ username: "lan", status: "active" });
    expect(await store().get("nobody")).toBeUndefined();
    expect(ddb.commandCalls(GetCommand)[0]!.args[0].input).toEqual({
      TableName: "engapp-testers",
      Key: { pk: "TESTER#lan", sk: "PROFILE" },
      ConsistentRead: true,
    });
  });

  test("saveSignIn stores failures and the lock, or clears the lock", async () => {
    ddb.on(UpdateCommand).resolves({});
    expect(await store().saveSignIn("lan", 0, new Date("2026-12-21T09:15:00Z"))).toBe(true);
    expect(await store().saveSignIn("lan", 2)).toBe(true);

    const [lock, count] = ddb.commandCalls(UpdateCommand).map((c) => c.args[0].input);
    expect(lock).toMatchObject({
      Key: { pk: "TESTER#lan", sk: "PROFILE" },
      UpdateExpression: "SET failedSignIns = :failures, lockedUntil = :until",
      ExpressionAttributeValues: { ":failures": 0, ":until": "2026-12-21T09:15:00.000Z" },
      ConditionExpression: "attribute_exists(pk)",
    });
    expect(count).toMatchObject({
      UpdateExpression: "SET failedSignIns = :failures REMOVE lockedUntil",
      ExpressionAttributeValues: { ":failures": 2 },
    });
  });

  const canceled = (...codes: string[]) =>
    new TransactionCanceledException({ message: "canceled", $metadata: {}, CancellationReasons: codes.map((Code) => ({ Code })) });
  const limits = { daily: 300, monthly: 3000 };
  const now = new Date("2026-12-21T09:00:00Z");

  test("countRequest adds to the day and month only under both limits, and sets lastUsedAt, in one transaction", async () => {
    ddb.on(TransactWriteCommand).resolves({});
    expect(await store().countRequest("lan", now, limits)).toBe("counted");

    const items = ddb.commandCalls(TransactWriteCommand)[0]!.args[0].input.TransactItems!.map((i) => i.Update!);
    expect(items[0]).toMatchObject({
      TableName: "engapp-testers",
      Key: { pk: "TESTER#lan", sk: "DAY#2026-12-21" },
      UpdateExpression: "ADD requests :one SET expiresAt = :expires",
      ConditionExpression: "attribute_not_exists(requests) OR requests < :limit",
      ExpressionAttributeValues: { ":one": 1, ":limit": 300, ":expires": now.getTime() / 1000 + 40 * 86_400 },
    });
    expect(items[1]).toMatchObject({
      Key: { pk: "TESTER#lan", sk: "MONTH#2026-12" },
      ConditionExpression: "attribute_not_exists(requests) OR requests < :limit",
      ExpressionAttributeValues: { ":one": 1, ":limit": 3000, ":expires": now.getTime() / 1000 + 400 * 86_400 },
    });
    expect(items[2]).toMatchObject({
      Key: { pk: "TESTER#lan", sk: "PROFILE" },
      UpdateExpression: "SET lastUsedAt = :now",
      ConditionExpression: "attribute_exists(pk)",
      ExpressionAttributeValues: { ":now": "2026-12-21T09:00:00.000Z" },
    });
  });

  test("countRequest reports which limit stopped it, or a missing tester", async () => {
    ddb
      .on(TransactWriteCommand)
      .rejectsOnce(canceled("ConditionalCheckFailed", "None", "None"))
      .rejectsOnce(canceled("None", "ConditionalCheckFailed", "None"))
      .rejectsOnce(canceled("None", "None", "ConditionalCheckFailed"));

    expect(await store().countRequest("lan", now, limits)).toBe("daily");
    expect(await store().countRequest("lan", now, limits)).toBe("monthly");
    expect(await store().countRequest("lan", now, limits)).toBe("missing");
  });

  test("countRequest retries a transaction conflict, then gives up", async () => {
    ddb.on(TransactWriteCommand).rejectsOnce(canceled("TransactionConflict", "None", "None")).resolvesOnce({});
    expect(await store().countRequest("lan", now, limits)).toBe("counted");
    expect(ddb.commandCalls(TransactWriteCommand)).toHaveLength(2);

    ddb.reset();
    ddb.on(TransactWriteCommand).rejects(canceled("TransactionConflict", "None", "None"));
    await expect(store().countRequest("lan", now, limits)).rejects.toThrow();
    expect(ddb.commandCalls(TransactWriteCommand)).toHaveLength(3);
  });

  test("a limit of 0 stops every request without writing", async () => {
    expect(await store().countRequest("lan", now, { daily: 0, monthly: 3000 })).toBe("daily");
    expect(await store().countRequest("lan", now, { daily: 5, monthly: 0 })).toBe("monthly");
    expect(ddb.commandCalls(TransactWriteCommand)).toHaveLength(0);
  });

  test("setLimits stores a tester's own limits", async () => {
    ddb.on(UpdateCommand).resolves({});
    expect(await store().setLimits("lan", { daily: 100, monthly: 1000 })).toBe(true);
    expect(ddb.commandCalls(UpdateCommand)[0]!.args[0].input).toMatchObject({
      Key: { pk: "TESTER#lan", sk: "PROFILE" },
      UpdateExpression: "SET dailyLimit = :daily, monthlyLimit = :monthly",
      ExpressionAttributeValues: { ":daily": 100, ":monthly": 1000 },
      ConditionExpression: "attribute_exists(pk)",
    });
  });

  test("other DynamoDB errors are not hidden", async () => {
    ddb.on(PutCommand).rejects(new Error("ProvisionedThroughputExceeded"));
    await expect(store().create("lan", "h", new Date())).rejects.toThrow("ProvisionedThroughputExceeded");
  });
});
