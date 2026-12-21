import { DescribeParametersCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, expect, test } from "vitest";
import { ssmKeyStore } from "../../src/admin/keys";

const ssm = mockClient(SSMClient);
beforeEach(() => ssm.reset());

test("save writes a SecureString with overwrite at /engapp/keys/<provider>", async () => {
  ssm.on(PutParameterCommand).resolves({ Version: 1 });
  await ssmKeyStore(new SSMClient({})).save("gemini", "AQ-test-not-a-real-key-0123456789abcdef");
  expect(ssm.commandCalls(PutParameterCommand)[0]!.args[0].input).toEqual({
    Name: "/engapp/keys/gemini",
    Value: "AQ-test-not-a-real-key-0123456789abcdef",
    Type: "SecureString",
    Overwrite: true,
    Tier: "Standard",
  });
});

test("status reads metadata only (DescribeParameters), across pages", async () => {
  ssm
    .on(DescribeParametersCommand)
    .resolvesOnce({
      Parameters: [{ Name: "/engapp/keys/openai", LastModifiedDate: new Date("2026-12-20T08:00:00Z") }],
      NextToken: "page-2",
    })
    .resolvesOnce({ Parameters: [{ Name: "/engapp/keys/gemini", LastModifiedDate: new Date("2026-12-21T09:00:00Z") }] });

  expect(await ssmKeyStore(new SSMClient({})).status()).toEqual([
    { provider: "gemini", set: true, updatedAt: "2026-12-21T09:00:00.000Z" },
    { provider: "claude", set: false },
    { provider: "openai", set: true, updatedAt: "2026-12-20T08:00:00.000Z" },
  ]);
  const calls = ssm.commandCalls(DescribeParametersCommand);
  expect(calls[0]!.args[0].input.ParameterFilters).toEqual([{ Key: "Name", Option: "BeginsWith", Values: ["/engapp/keys/"] }]);
  expect(calls[1]!.args[0].input.NextToken).toBe("page-2");
});
