import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, test } from "vitest";
import { dynamoModelStore } from "../../src/shared/models";

const ddb = mockClient(DynamoDBDocumentClient);
const store = () => dynamoModelStore("engapp-testers", DynamoDBDocumentClient.from({} as never));
const Key = { pk: "SETTINGS", sk: "MODELS" };

beforeEach(() => ddb.reset());

describe("DynamoDB model store", () => {
  test("reads the choices, and none before the first one", async () => {
    ddb.on(GetCommand).resolvesOnce({}).resolvesOnce({ Item: { ...Key, claude: "claude-haiku-5-5" } });

    expect(await store().read()).toEqual({});
    expect(await store().read()).toEqual({ claude: "claude-haiku-5-5" });
    expect(ddb.commandCalls(GetCommand)[0]!.args[0].input).toEqual({ TableName: "engapp-testers", Key, ConsistentRead: true });
  });

  test("choosing sets the AI's attribute; Automatic removes it", async () => {
    ddb.on(UpdateCommand).resolves({});
    await store().choose("gemini", "gemini-3.8-flash");
    await store().choose("gemini", undefined);

    const [set, remove] = ddb.commandCalls(UpdateCommand).map((call) => call.args[0].input);
    expect(set).toEqual({
      TableName: "engapp-testers",
      Key,
      UpdateExpression: "SET #provider = :model",
      ExpressionAttributeNames: { "#provider": "gemini" },
      ExpressionAttributeValues: { ":model": "gemini-3.8-flash" },
    });
    expect(remove).toEqual({
      TableName: "engapp-testers",
      Key,
      UpdateExpression: "REMOVE #provider",
      ExpressionAttributeNames: { "#provider": "gemini" },
    });
  });
});
