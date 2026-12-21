// Builds every Lambda and loads each bundle in a plain Node process the way the Lambda runtime does
// (an ES module, with the awslambda global), so a bundle that can't even start fails here, not in AWS.
// A separate process matters: Vitest's own module loader provides things (like `require`) Lambda doesn't.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, expect, test } from "vitest";

const root = resolve(import.meta.dirname, "..");
const lambdas = ["proxy", "admin"];

beforeAll(() => {
  execFileSync(process.execPath, ["build.mjs"], { cwd: root, stdio: "pipe" });
}, 60_000);

test.each(lambdas)("the %s bundle loads in the Lambda runtime's way and exports a handler", (name) => {
  const url = pathToFileURL(resolve(root, "dist", name, "index.mjs")).href;
  const script = `
    globalThis.awslambda = { streamifyResponse: (f) => f, HttpResponseStream: { from: () => ({ write() {}, end() {} }) } };
    const bundle = await import(${JSON.stringify(url)});
    console.log(typeof bundle.handler);`;
  let output: string;
  try {
    output = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, AWS_REGION: "ap-southeast-1" },
    });
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? error);
    throw new Error(stderr.split("\n").filter((line) => /Error/.test(line) && line.length < 300).join("\n") || "bundle failed to load");
  }
  expect(output.trim()).toBe("function");
});
