/**
 * Child of core-build-guard.test.ts. It loads `src/transforms/package-build.ts` and
 * `@gwenjs/app/resolve` from SOURCE, through the repository source aliases and with NO define,
 * the way a dev server that reads the app from source sees them. It prints one JSON line:
 * `{ build, dev }`, where `build` is the result of `buildOf(name)` and `dev` is
 * `typeof __GWEN_DEV__` in this process.
 *
 * argv: <project root> <package name>. The raw `createServer` is allowed here: the suite helper
 * `tests/isolated-server.ts` needs vitest `inject()`, which a child process does not have.
 */

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { gwenSourceAliases } from "../../../../../vitest.aliases.ts";

declare const __GWEN_DEV__: boolean | undefined;

const [root, name] = process.argv.slice(2);
if (root === undefined || name === undefined) {
  throw new Error("usage: core-build-child <project root> <package name>");
}

const packageBuild = fileURLToPath(
  new URL("../../../src/transforms/package-build.ts", import.meta.url),
);
const cacheDir = join(root, ".vite-cache");
mkdirSync(cacheDir, { recursive: true });

const server = await createServer({
  configFile: false,
  root,
  cacheDir,
  logLevel: "silent",
  appType: "custom",
  resolve: { alias: gwenSourceAliases() },
  server: { middlewareMode: true, host: "127.0.0.1", hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  const mod = await server.ssrLoadModule(packageBuild);
  const create: unknown = mod.createPackageBuildLookup;
  if (typeof create !== "function") throw new Error("createPackageBuildLookup is not exported");
  const lookup: unknown = create(root);
  const buildOf =
    typeof lookup === "object" && lookup !== null && "buildOf" in lookup ? lookup.buildOf : null;
  if (typeof buildOf !== "function") throw new Error("lookup.buildOf is not a function");
  const build: unknown = await buildOf.call(lookup, name);
  process.stdout.write(`${JSON.stringify({ build, dev: typeof __GWEN_DEV__ })}\n`);
} finally {
  await server.close();
}
