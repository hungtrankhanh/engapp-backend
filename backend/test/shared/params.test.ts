import { GetParameterCommand, ParameterAlreadyExists, ParameterNotFound, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { mockClient } from "aws-sdk-client-mock";
import { describe, expect, test, vi } from "vitest";
import { cachedParameter, createIfMissing, optionalParameter, ssmReader } from "../../src/shared/params";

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

describe("createIfMissing", () => {
  const notFound = () => new ParameterNotFound({ message: "missing", $metadata: {} });
  const exists = () => new ParameterAlreadyExists({ message: "exists", $metadata: {} });

  test("reads the parameter when it exists, and never writes", async () => {
    const ssm = mockClient(SSMClient);
    ssm.on(GetParameterCommand).resolves({ Parameter: { Value: "kept" } });
    const make = vi.fn(() => "new");

    expect(await createIfMissing(make, new SSMClient({}))("/engapp/token-signing-key")).toBe("kept");
    expect(make).not.toHaveBeenCalled();
    expect(ssm.commandCalls(PutParameterCommand)).toHaveLength(0);
  });

  test("creates the parameter only when it is missing, without overwrite", async () => {
    const ssm = mockClient(SSMClient);
    ssm.on(GetParameterCommand).rejects(notFound());
    ssm.on(PutParameterCommand).resolves({});

    expect(await createIfMissing(() => "new", new SSMClient({}))("/engapp/token-signing-key")).toBe("new");
    expect(ssm.commandCalls(PutParameterCommand)[0]!.args[0].input).toEqual({
      Name: "/engapp/token-signing-key",
      Value: "new",
      Type: "SecureString",
      Overwrite: false,
      Tier: "Standard",
    });
  });

  test("reads the other's value when two starts race", async () => {
    const ssm = mockClient(SSMClient);
    ssm.on(GetParameterCommand).rejectsOnce(notFound()).resolves({ Parameter: { Value: "theirs" } });
    ssm.on(PutParameterCommand).rejects(exists());

    expect(await createIfMissing(() => "mine", new SSMClient({}))("/engapp/token-signing-key")).toBe("theirs");
  });

  test("other errors are not swallowed", async () => {
    mockClient(SSMClient).on(GetParameterCommand).rejects(new Error("AccessDenied"));
    await expect(createIfMissing(() => "x", new SSMClient({}))("/engapp/token-signing-key")).rejects.toThrow("AccessDenied");
  });
});

describe("optionalParameter", () => {
  test("a parameter never created reads as undefined; other errors are not hidden", async () => {
    expect(await optionalParameter(async () => "k")).toBe("k");
    expect(await optionalParameter(async () => Promise.reject(new ParameterNotFound({ message: "x", $metadata: {} })))).toBeUndefined();
    await expect(optionalParameter(async () => Promise.reject(new Error("AccessDenied")))).rejects.toThrow("AccessDenied");
  });
});
