// Bundles each Lambda into one ES module for Terraform to zip (infra/modules/lambda).
import { build } from "esbuild";

const lambdas = ["proxy", "admin"];

await Promise.all(
  lambdas.map((name) =>
    build({
      entryPoints: [`src/${name}/handler.ts`],
      outfile: `dist/${name}/index.mjs`,
      bundle: true,
      platform: "node",
      target: "node22",
      format: "esm",
      minify: true,
      sourcemap: false,
      legalComments: "none",
      // The AWS SDK is CommonJS and calls require("node:https"); an ES module bundle needs a real require.
      banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
      loader: { ".html": "text" },
      logLevel: "warning",
    }),
  ),
);
