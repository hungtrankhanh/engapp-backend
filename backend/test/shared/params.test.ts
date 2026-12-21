import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { mockClient } from "aws-sdk-client-mock";
import { expect, test, vi } from "vitest";
import { cachedParameter, ssmReader } from "../../src/shared/params";

test("ssmReader asks Parameter Store for the decrypted value", async () => {
  const ssm = mockClient(SSMClient);
  ssm.on(GetParameterCommand, { Name: "/engapp/admin/config", WithDecryption: true }).resolves({
    Parameter: { Value: '{"a":1}' },
  });

  expect(await ssmReader(new SSMClient({}))("/engapp/admin/config")).toBe('{"a":1}');
});

test("ssmReader fails when the parameter has no value", async () => {
  mockClient(SSMClient).on(GetParameterCommand).resolves({ Parameter: {} });
  await expect(ssmReader(new SSMClient({}))("/engapp/missing")).rejects.toThrow("/engapp/missing");
});

test("reads a parameter once and serves it from memory for 5 minutes", async () => {
  let clock = 0;
  const read = vi.fn(async () => "value");
  const get = cachedParameter("/engapp/admin/config", { read, now: () => clock });

  expect(await get()).toBe("value");
  clock = 299_999;
  expect(await get()).toBe("value");
  expect(read).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledWith("/engapp/admin/config");
});

test("reads it again after 5 minutes", async () => {
  let clock = 0;
  const read = vi.fn().mockResolvedValueOnce("old").mockResolvedValueOnce("new");
  const get = cachedParameter("/engapp/keys/gemini", { read, now: () => clock });

  expect(await get()).toBe("old");
  clock = 300_000;
  expect(await get()).toBe("new");
  expect(read).toHaveBeenCalledTimes(2);
});

test("a failed read is not cached", async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error("throttled")).mockResolvedValueOnce("value");
  const get = cachedParameter("/engapp/admin/config", { read, now: () => 0 });

  await expect(get()).rejects.toThrow("throttled");
  expect(await get()).toBe("value");
});
