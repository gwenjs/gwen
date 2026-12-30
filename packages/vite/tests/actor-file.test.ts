/**
 * @file Dev gives each actor the file that defines it, relative to the project root. Real Vite dev
 * server (module runner), then a release build.
 */

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServerModuleRunner } from "vite";
import { afterEach, describe, expect, it } from "vitest";

import { gwenSourceAliases } from "../../../vitest.aliases.ts";
import { gwenVitePlugin } from "../src/plugins/index.js";
import { build, createServer } from "./isolated-server.js";

const PACKAGE = fileURLToPath(new URL("../", import.meta.url));
const HEAD = `import { defineActor, definePrefab } from "@gwenjs/core/actor";\n`;
const ACTOR = (name: string): string => `defineActor("${name}", definePrefab([]), () => ({}))`;

/** Every shape an actor is written in. `app` is the project root, `kit` sits outside it. */
const FILES: Readonly<Record<string, string>> = {
  "app/src/default.ts": `${HEAD}export default ${ACTOR("first")};\n`,
  "app/src/two.ts": `${HEAD}export const Named = ${ACTOR("named")};
export const Bare = defineActor(definePrefab([]), () => ({}));\n`,
  "app/src/beside.ts": `${HEAD}export const HP = 10;\nexport const Beside = ${ACTOR("beside")};\n`,
  "app/src/factory.ts": `${HEAD}export const make = () => ${ACTOR("made")};\n`,
  "app/src/actors/off.ts": `${HEAD}export const Off = ${ACTOR("off")};\n`,
  "kit/a.ts": `${HEAD}export const Outside = ${ACTOR("outside")};\n`,
  "app/node_modules/fixture-actor/package.json": `{ "name": "fixture-actor", "type": "module", "exports": "./index.js" }`,
  "app/node_modules/fixture-actor/index.js": `${HEAD}export const Packaged = ${ACTOR("packaged")};\n`,
  "app/src/entry.ts": `export { default as First } from "./default";
export { Named, Bare } from "./two";
export { Beside } from "./beside";
export { make } from "./factory";
export { Off } from "./actors/off";
export { Outside } from "../../kit/a";
export { Packaged } from "fixture-actor";
`,
  "app/src/game.ts": `${HEAD}import { createEngine } from "@gwenjs/core/node";
const make = () => ${ACTOR("hero")};
export async function twice() {
  const engine = await createEngine({ maxEntities: 16 });
  try {
    await engine.use(make().plugin);
    await engine.use(make().plugin);
    return "accepted";
  } catch (error) {
    return String(error);
  } finally {
    await engine.stop();
  }
}
`,
};

const roots: string[] = [];
const closers: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** The files above under this package, so `@gwenjs/*` resolves, and a module runner on `app`. */
async function project() {
  const base = mkdtempSync(path.join(PACKAGE, ".actor-file-"));
  roots.push(base);
  for (const [file, text] of Object.entries(FILES)) {
    mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
    writeFileSync(path.join(base, file), text);
  }
  const root = path.join(base, "app");
  // New plugins at each call: a build never shares those of a server.
  const shared = () => ({
    configFile: false as const,
    root,
    logLevel: "silent" as const,
    plugins: [gwenVitePlugin({ actors: { hmr: false } })],
    resolve: { alias: gwenSourceAliases() },
    ssr: { noExternal: ["fixture-actor"] },
  });
  const server = await createServer({
    ...shared(),
    appType: "custom",
    cacheDir: path.join(root, ".vite"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null, fs: { allow: [base] } },
  });
  closers.push(() => server.close());
  const runner = createServerModuleRunner(server.environments.ssr);
  closers.push(() => runner.close());
  return { root, shared, load: (file: string) => runner.import(`/${file}`) };
}

/** The text of every chunk of a release build of `src/entry.ts`. */
async function released(
  root: string,
  shared: Awaited<ReturnType<typeof project>>["shared"],
): Promise<string> {
  const out = path.join(root, "dist");
  await build({
    ...shared(),
    mode: "production",
    ssr: { noExternal: true },
    build: { ssr: "src/entry.ts", outDir: out, minify: true },
  });
  return readdirSync(out, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.m?js$/.test(file))
    .map((file) => readFileSync(path.join(out, file), "utf8"))
    .join("\n");
}

describe("the file of an actor", () => {
  it("file shapes", async () => {
    const { root, shared, load } = await project();
    const entry = await load("src/entry.ts");
    const made: unknown = entry.make();

    const files = Object.fromEntries(
      Object.entries({ ...entry, make: made }).map(([name, definition]) => [
        name,
        typeof definition === "object" && definition !== null && "__actorFile__" in definition
          ? definition.__actorFile__
          : undefined,
      ]),
    );

    expect(files).toEqual({
      First: "src/default.ts",
      Named: "src/two.ts",
      Bare: "src/two.ts",
      Beside: "src/beside.ts",
      make: "src/factory.ts",
      Off: "src/actors/off.ts",
      Outside: "../kit/a.ts",
      Packaged: undefined,
    });
    const release = await released(root, shared);
    expect(release).toContain("beside");
    expect(release).not.toContain("__actorFile__");
    expect(release).not.toMatch(/src\/(default|two|beside|factory|actors)|kit\/a/);
  }, 120_000);

  it("one file twice", async () => {
    const { load } = await project();
    const game = await load("src/game.ts");

    const refused: unknown = await game.twice();

    expect(refused).toContain("CORE:ACTOR_NAME_DUPLICATE");
    expect(refused).toContain('named "hero" (src/game.ts).');
  }, 120_000);
});
