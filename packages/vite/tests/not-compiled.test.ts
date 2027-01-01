/**
 * `notCompiled` of `@gwenjs/vite/internal`: what `gwenLibrary()` would still write in one built
 * file of a package.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as internal from "../src/internal.js";
import * as parser from "../src/pipeline/parse.js";
import { build } from "./isolated-server.js";
import {
  AGAIN,
  BUILT,
  buildKit,
  libraryPlugins,
  removeTemps,
  writeTemp,
} from "./library-support.js";

const BUILDS = { timeout: 60_000 };

/** The rule, once it is there. */
function notCompiled(code: string): Promise<string[] | undefined> {
  expect(internal.notCompiled, "the rule of @gwenjs/vite/internal").toBeTypeOf("function");
  return internal.notCompiled(code);
}

const ACTORS = `import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";\n`;
const SYSTEM = `import { defineSystem } from "@gwenjs/core/system";\n`;
const SCENE = `import { defineScene, onEnter } from "@gwenjs/core/scene";\n`;

/** A built scene whose `onEnter` handler is `body`: `["Rain"]` when it misses its context. */
function handler(body: string): Promise<string[] | undefined> {
  return notCompiled(`${SCENE}import { useActor } from "@gwenjs/core/actor";
import { items, load, open, spawnAll, use } from "./help.js";
var Rain = defineScene("drops:rain", () => {
  onEnter(async (event) => {
    ${body}
  });
});
`);
}

/** Each body of `found` misses its context, and no body of `nothing` does. */
async function expectHandlers(found: readonly string[], nothing: readonly string[]): Promise<void> {
  for (const body of found) expect(await handler(body), body).toEqual(["Rain"]);
  for (const body of nothing) expect(await handler(body), body).toBeUndefined();
}

/** The built files of a package of `sources`, with `gwenLibrary()` or without it. */
async function chunksOf(
  sources: Readonly<Record<string, string>>,
  { compiled = true, minify = false } = {},
): Promise<string[]> {
  const manifest = JSON.stringify({ name: "chunk-kit", type: "module" });
  const result = await build({
    configFile: false,
    root: writeTemp({ "package.json": manifest, ...sources }),
    logLevel: "silent",
    mode: "production",
    plugins: compiled ? await libraryPlugins() : [],
    build: {
      write: false,
      lib: { entry: "src/index.ts", formats: ["es"], fileName: "index" },
      // Not `build.minify`, which `gwenLibrary()` turns off.
      rollupOptions: { external: /^@gwenjs\//, output: { minify } },
    },
  });
  return (Array.isArray(result) ? result : [result]).flatMap((group) =>
    "output" in group
      ? group.output.flatMap((item) => (item.type === "chunk" ? [item.code] : []))
      : [],
  );
}

afterEach(removeTemps);
afterEach(() => vi.restoreAllMocks());

describe("notCompiled", () => {
  it("finds the unwritten", async () => {
    const names = `${ACTORS}var Body = definePrefab([]);
var Drop = defineActor(Body, () => ({}));
`;
    expect(await notCompiled(names)).toEqual(["Body", "Drop"]);

    const deps = `${ACTORS}var Drop = defineActor("Drop", null, () => ({}));
var Cloud = defineActor("Cloud", null, () => ({ drops: useActor(Drop) }));
`;
    expect(await notCompiled(deps)).toEqual(["Cloud"]);

    const named = `${SYSTEM}import { defineLayout } from "@gwenjs/core/actor";
var Falling = defineSystem(() => {});
var Room = defineLayout(() => ({}));
export { Falling, Room };
`;
    expect(await notCompiled(named)).toEqual(["Falling", "Room"]);

    await expectHandlers(["await load();\n    spawnAll();"], []);

    const anonymous = `${SCENE}import { spawnAll } from "./help.js";
export function setup() {
  onEnter(async () => {
    await Promise.resolve();
    spawnAll();
  });
}
`;
    expect(await notCompiled(anonymous)).toEqual([]);

    // A bundler writes `let last;` as `var last;`: as a `const` in the text, it would not parse.
    const bare = `${SYSTEM}var last;
var Falling = defineSystem(() => {});
`;
    expect(await notCompiled(bare)).toEqual(["Falling"]);
  });

  it("ignores compiled code", BUILDS, async () => {
    const built = [await buildKit(), await buildKit({ root: AGAIN })];
    for (const { code } of built) expect(await notCompiled(code)).toBeUndefined();

    for (const file of ["asyncContext.js", "asyncEach.js", "executeAsync.js"]) {
      expect(await notCompiled(readFileSync(join(BUILT, file), "utf8")), file).toBeUndefined();
    }

    const components = `import { defineComponent, Types } from "@gwenjs/core";
var Height = defineComponent({ name: "drops:height", schema: { y: Types.f32 } });
var fall = (speed) => speed < 0;
export { Height, fall };
`;
    expect(await notCompiled(components)).toBeUndefined();

    const byHand = `${ACTORS}${SYSTEM}var Body = definePrefab([], { name: "Body" });
var Drop = defineActor("Drop", Body, () => ({}));
var Cloud = defineActor("Cloud", Body, () => ({ drops: useActor(Drop) }), { deps: [Drop] });
var Falling = defineSystem("Falling", () => {});
export { Cloud, Falling };
`;
    expect(await notCompiled(byHand)).toBeUndefined();

    const kept = `${ACTORS}var Drop = __gwenKept(defineActor(null, () => ({})));
function __gwenKept(value) {
  return value;
}
export { Drop as default };
`;
    expect(await notCompiled(kept)).toBeUndefined();

    // Only a top-level `var` was a `const`: a nested one stays what the author wrote.
    const nested = `${SYSTEM}function make() {
  var Falling = defineSystem(() => {});
  return Falling;
}
export { make };
`;
    expect(await notCompiled(nested)).toBeUndefined();

    // A guard written by hand says nothing about compilation.
    const guards = [
      `typeof __GWEN_DEV__ !== "undefined" ? __GWEN_DEV__ : globalThis.process?.env?.NODE_ENV !== "production"`,
      "__GWEN_DEV__",
    ];
    for (const guard of guards) {
      const check = `var checked = (value) => (${guard}) && value < 0 && console.warn(value);\n`;
      const system = `${SYSTEM}${check}var Falling = defineSystem("Falling", () => {});\n`;
      const actor = `${ACTORS}${check}var Drop = defineActor("Drop", null, () => ({}));\n`;
      expect(await notCompiled(system), guard).toBeUndefined();
      expect(await notCompiled(actor), guard).toBeUndefined();
      const unnamed = `${actor}var Cloud = defineActor(null, () => ({}));\n`;
      expect(await notCompiled(unnamed), guard).toEqual(["Cloud"]);
    }
  });

  it("parses only on need", async () => {
    const parsed = vi.spyOn(parser, "parseModule");

    const other = `import { defineComponent } from "@gwenjs/core";
import { defineGwenModule } from "@gwenjs/kit/module";
var A = defineComponent({ name: "a", schema: {} });
export default defineGwenModule({ meta: { name: "a" }, setup() {} });
`;
    expect(await notCompiled(other)).toBeUndefined();
    expect(parsed).not.toHaveBeenCalled();

    const words = [
      "defineActor",
      "definePrefab",
      "defineSystem",
      "defineLayout",
      "onEnter",
      "onExit",
      "onPreload",
      "withAsyncContext",
    ];
    for (const word of words) {
      parsed.mockClear();
      await notCompiled(`export const ${word}Text = "${word}";\nvoid ${word};\n`);
      expect(parsed, word).toHaveBeenCalled();
    }
  });

  it("never rejects", async () => {
    await expect(notCompiled(`${SYSTEM}var Falling = defineSystem(`)).resolves.toBeUndefined();

    // `gwen:actor-name` refuses this file: `A` is declared after `B`. The system still counts.
    const refused = `${ACTORS}${SYSTEM}var B = defineActor("B", null, () => ({ a: useActor(A) }));
var A = defineActor("A", null, () => ({}));
var Falling = defineSystem(() => {});
`;
    await expect(notCompiled(refused)).resolves.toEqual(["Falling"]);
  });

  it("flags a let system", BUILDS, async () => {
    const pkg = JSON.stringify({ name: "let-kit", type: "module" });
    // The bundler writes all three as `var X = defineSystem(...)`, which the source never held.
    const lets = writeTemp({
      "package.json": pkg,
      "src/index.ts": `import { defineLayout } from "@gwenjs/core/actor";
import { defineSystem } from "@gwenjs/core/system";

export let Falling = defineSystem(() => {});
export var Room = defineLayout(() => ({}));
`,
    });
    const aliased = writeTemp({
      "package.json": pkg,
      "src/index.ts": `import { defineSystem } from "@gwenjs/core/system";
const sys = defineSystem;
export const Aliased = sys(() => {});
`,
    });

    const { code: letCode } = await buildKit({ root: lets });
    const { code: aliasedCode } = await buildKit({ root: aliased });

    expect(await notCompiled(letCode)).toEqual(["Falling", "Room"]);
    expect(await notCompiled(aliasedCode)).toEqual(["Aliased"]);
  });

  it("renamed builds", BUILDS, async () => {
    const part = (name: string) => `${SYSTEM}${ACTORS}const Falling = defineSystem(() => {});
const Drop = /* @__PURE__ */ defineActor(definePrefab([]), () => ({}));
export const ${name} = () => [Falling, useActor(Drop)];
`;
    const chunks = await chunksOf({
      "src/index.ts": `export { one } from "./one.js";
export { two } from "./two.js";
export const lazy = () => import("./lazy.js");
`,
      "src/one.ts": part("one"),
      "src/two.ts": part("two"),
      "src/lazy.ts": part("three"),
    });

    expect(chunks.length, "chunks").toBeGreaterThan(1);
    expect(chunks.join("")).toContain("Falling$1");
    for (const code of chunks) expect(await notCompiled(code), code).toBeUndefined();
  });

  it("aliased import", BUILDS, async () => {
    const sources = { "src/index.ts": `${SYSTEM}export const Falling = defineSystem(() => {});\n` };

    const [compiled = ""] = await chunksOf(sources, { minify: true });
    const [bare = ""] = await chunksOf(sources, { minify: true, compiled: false });

    for (const code of [compiled, bare]) expect(code).toMatch(/defineSystem as \w/);
    expect(await notCompiled(compiled)).toBeUndefined();
    expect(await notCompiled(bare)).toHaveLength(1);
  });

  it("plain call", async () => {
    await expectHandlers(
      [
        "await load();\n    useActor(Drop).spawn();",
        "await load();\n    spawnAll();",
        "function place() {}\n    await load();\n    place();",
        "await load();\n    items.forEach(() => spawnAll());",
        // A `var` of the same name elsewhere hides neither an import nor a local.
        "function other() { var spawnAll = 1; return spawnAll; }\n    await event.load();\n    spawnAll();",
        "var place = () => useActor(Drop);\n    await event.load();\n    place();",
      ],
      [
        "await load();\n    event.progress();",
        "spawnAll();\n    await load();",
        "await load();",
        'await load();\n    parseInt("1");\n    structuredClone(event);',
      ],
    );
  });

  it("in a loop", async () => {
    await expectHandlers(
      [
        "for (const item of items) { spawnAll(); await load(item); }",
        "for (; open(); ) await load();",
        "while (open()) await load();",
        "do { spawnAll(); await load(); } while (event.more);",
        // No test: the update still runs after the body. A method is awaited, so only it is found.
        "for (;; spawnAll()) await event.load();",
        "for (;; spawnAll()) { await event.load(); if (event.done) break; }",
      ],
      [
        "for (const item of open()) await event.load(item);",
        "for (let i = open(); i < 3; i++) await event.load(i);",
      ],
    );
  });

  it("in a try", async () => {
    await expectHandlers(
      [
        "try { await load(); } finally { spawnAll(); }",
        "try { await load(); } catch { spawnAll(); }",
      ],
      ["try { await load(); } catch (error) { console.error(error); }"],
    );
  });

  it("for await", async () => {
    await expectHandlers(
      [
        "for await (const item of items) use(item);",
        "for await (const item of items) item.show();\n    spawnAll();",
      ],
      ["for await (const item of open()) item.show();"],
    );
  });

  it("await using", async () => {
    await expectHandlers(
      [
        "{ await using file = open(); }\n    spawnAll();",
        "for (const item of items) { await using file = open(item); }",
        "for (await using file of items) use(file);",
      ],
      ["{ await using file = open(); use(file); }"],
    );
  });

  it("same expression", async () => {
    await expectHandlers(["use(await load());"], ["await load(use());"]);
  });
});
