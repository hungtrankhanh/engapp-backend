// The owner's model choice for each AI (BE-11): one item in the testers table. An AI without a choice is
// Automatic: the model the app asked for answers.
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { Provider } from "./providers";

export type ModelChoices = Partial<Record<Provider, string>>;
export type AllowedModels = Record<Provider, readonly string[]>;

export interface ModelStore {
  read(): Promise<ModelChoices>;
  /** Sets the AI's model; undefined goes back to Automatic. */
  choose(provider: Provider, model: string | undefined): Promise<void>;
}

/** The allowlist from Terraform (`allowed_models`). */
export const allowedModels = (): AllowedModels =>
  JSON.parse(process.env["ALLOWED_MODELS"] ?? '{"gemini":[],"claude":[],"openai":[]}') as AllowedModels;

export function dynamoModelStore(
  table: string,
  client: DynamoDBDocumentClient = DynamoDBDocumentClient.from(new DynamoDBClient({})),
): ModelStore {
  const item = { TableName: table, Key: { pk: "SETTINGS", sk: "MODELS" } };
  return {
    async read() {
      const { gemini, claude, openai } = (await client.send(new GetCommand({ ...item, ConsistentRead: true }))).Item ?? {};
      return { ...(gemini ? { gemini } : {}), ...(claude ? { claude } : {}), ...(openai ? { openai } : {}) };
    },
    async choose(provider, model) {
      const names = { ExpressionAttributeNames: { "#provider": provider } };
      await client.send(
        new UpdateCommand(
          model === undefined
            ? { ...item, ...names, UpdateExpression: "REMOVE #provider" }
            : { ...item, ...names, UpdateExpression: "SET #provider = :model", ExpressionAttributeValues: { ":model": model } },
        ),
      );
    },
  };
}
