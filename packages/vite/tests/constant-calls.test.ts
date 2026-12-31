/**
 * The build runs the `check` of the `constantCalls` of a module (#2067): the public `gwen()`, a
 * real `vite build` or dev server, and the fixture kit of `fixtures/constant-calls` in a temp game.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { GwenError } from "@gwenjs/schema";
import { createLogger, type Logger, type ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwen, type GwenPluginOptions } from "../src/index.js";
import type { GwenTransformPipelineApi } from "../src/pipeline/transform-pipeline.js";
import { defineLevel } from "./fixtures/constant-calls/kit/index.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";

const fixture = fileURLToPath(new URL("./fixtures/constant-calls/", import.meta.url));
const schema = fileURLToPath(new URL("../../schema/", import.meta.url));
const vitePackage = fileURLToPath(new URL("../", import.meta.url));
const tools = fileURLToPath(new URL("../node_modules/", import.meta.url));

const TIMEOUT = 60_000;
const UNIT = "gwen:constant-calls";
const CONFIG = 'import kit from "block-kit/module";\nexport default { modules: [kit] };\n';
const IMPORT = 'import { block } from "block-kit";\n';
const FLAT = "block({ w: 4, h: 0 });\n";
const REASON = "A block has `h: 0`.";
const FAILED = "VITE:TRANSFORM_UNIT_FAILED";
const PROMISE_LINE = "blocks:block: `check` returned a promise, it must be synchronous.";
/** A package with a `block` of its own, and no `./module`. */
const OTHER_KIT = {
  "node_modules/other-kit/package.json": '{ "name": "other-kit", "type": "module" }\n',
  "node_modules/other-kit/index.js": "export function block(data) {\n  return data;\n}\n",
};

const roots: string[] = [];
const servers: ViteDevServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

/** A temp game: the fixture kit installed, the fixture game files, then `files`. */
function openGame(files: Readonly<Record<string, string>> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-constant-calls-")));
  roots.push(root);
  const modules = join(root, "node_modules");
  mkdirSync(join(modules, "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit", "schema"]) {
    symlinkSync(join(tools, "@gwenjs", name), join(modules, "@gwenjs", name), "dir");
  }
  symlinkSync(vitePackage, join(modules, "@gwenjs", "vite"), "dir");
  symlinkSync(join(tools, "vite"), join(modules, "vite"), "dir");
  cpSync(join(fixture, "kit"), join(modules, "block-kit"), { recursive: true });
  cpSync(join(fixture, "game"), root, { recursive: true });
  write(root, "package.json", '{ "private": true, "type": "module" }\n');
  write(root, "gwen.config.ts", CONFIG);
  for (const [file, text] of Object.entries(files)) write(root, file, text);
  return root;
}

/** An info logger that keeps the lines of the unit, and the errors. */
function recording(): { logger: Logger; lines: string[]; errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  const logger = createLogger("silent");
  logger.info = (message) => {
    if (message.startsWith(`[${UNIT}]`)) lines.push(message);
  };
  logger.error = (message) => {
    errors.push(message);
  };
  return { logger, lines, errors };
}

/** A production build of `src/main.ts`, which imports each of `files`. `failure` is "" when it passes. */
async function built(root: string, files: readonly string[], options: GwenPluginOptions = {}) {
  write(root, "src/main.ts", files.map((file) => `import "./${file}";\n`).join(""));
  const { logger, lines } = recording();
  const previous = process.env["NODE_ENV"];
  process.env["NODE_ENV"] = "production";
  try {
    await build({
      configFile: false,
      root,
      mode: "production",
      customLogger: logger,
      plugins: [gwen({ root, ...options })],
      build: { write: false, rollupOptions: { input: join(root, "src/main.ts") } },
    });
    return { failure: "", count: 0, lines };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const count = "errors" in error && Array.isArray(error.errors) ? error.errors.length : 1;
    return { failure: stripVTControlCharacters(error.message), count, lines };
  } finally {
    if (previous === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = previous;
  }
}

function causeOf(error: unknown): unknown {
  return typeof error === "object" && error !== null && "cause" in error ? error.cause : undefined;
}

/** A dev server of the game, and what it answers for one file. */
async function served(root: string, options: GwenPluginOptions = {}) {
  const { logger, lines, errors } = recording();
  const plugins = gwen({ root, ...options });
  const server = await createServer({
    configFile: false,
    root,
    customLogger: logger,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    plugins: [plugins, withoutPrebundle()],
    server: { middlewareMode: true, hmr: false, watch: null, fs: { strict: false } },
  });
  servers.push(server);
  const api: GwenTransformPipelineApi | undefined = plugins.find(
    (plugin) => plugin.name === "gwen:transform-pipeline",
  )?.api;
  /** The served code, or the message and the place of the refusal. */
  const ask = async (file: string) => {
    try {
      const result = await server.environments.client.transformRequest(`/${file}`);
      return { code: result?.code ?? "", message: "", place: undefined, shown: undefined };
    } catch (error) {
      // A refusal of the plugin container is a plain object, not an `Error`.
      if (typeof error !== "object" || error === null || !("message" in error)) throw error;
      const loc: unknown = "loc" in error ? error.loc : undefined;
      const place =
        typeof loc === "object" && loc !== null && "line" in loc && "column" in loc
          ? { line: loc.line, column: loc.column }
          : undefined;
      const message = stripVTControlCharacters(String(error.message));
      // The error of the pipeline, under the one of Vite.
      return { code: "", message, place, shown: causeOf(error) };
    }
  };
  return { server, ask, lines, errors, names: (): readonly string[] => api?.names ?? [] };
}

/** The 1-based line and 0-based column of `needle` in `source`, `add` characters on. */
function placeOf(source: string, needle: string, add = 0): { line: number; column: number } {
  const offset = source.indexOf(needle) + add;
  const before = source.slice(0, offset).split("\n");
  return { line: before.length, column: before.at(-1)?.length ?? 0 };
}

/** A file whose `check` returns what `name` says. */
function returning(name: string): string {
  return `${IMPORT}block({ w: 4, h: 1, returns: "${name}" });\n`;
}

function openReturning(names: readonly string[]): string {
  return openGame(Object.fromEntries(names.map((name) => [`src/${name}.ts`, returning(name)])));
}

/** For each file, what the dev server stops with, or "passes". */
async function stopsOf(root: string, names: readonly string[]): Promise<Record<string, unknown>> {
  const { ask } = await served(root);
  const stops: Record<string, unknown> = {};
  for (const name of names) {
    const { message, place, shown } = await ask(`src/${name}.ts`);
    if (message === "") stops[name] = "passes";
    else {
      const code = shown instanceof GwenError ? shown.code : shown;
      const said = message.includes(PROMISE_LINE) ? PROMISE_LINE : message;
      stops[name] = { code, said, place };
    }
  }
  return stops;
}

/** The stop of a promise, at the argument of the call. */
function refusedPromise(name: string): unknown {
  return { code: FAILED, said: PROMISE_LINE, place: placeOf(returning(name), "{ w") };
}

/** What no one handled while `work` ran. Node tells it before the next macrotask. */
async function unhandledOf(work: () => Promise<void>): Promise<unknown[]> {
  const left: unknown[] = [];
  const keep = (reason: unknown): void => {
    left.push(reason);
  };
  process.on("unhandledRejection", keep);
  try {
    await work();
    await new Promise((resolve) => setImmediate(resolve));
    return left;
  } finally {
    process.off("unhandledRejection", keep);
  }
}

function fixtureSource(file: string): string {
  return readFileSync(join(fixture, "game", file), "utf8");
}

/** What the running game throws for this level. */
function thrownByGame(level: unknown): string {
  try {
    defineLevel(level);
  } catch (error) {
    if (error instanceof Error) return error.message;
  }
  return "the game threw nothing";
}

describe("constant calls in the build", { timeout: TIMEOUT }, () => {
  it("a flat block stops the build", async () => {
    const at = placeOf(fixtureSource("src/scenes/Level.ts"), "h: 0", 3);

    const { failure } = await built(openGame(), ["scenes/Level"]);

    expect(at).toEqual({ line: 9, column: 50 });
    expect(failure).toContain(`src/scenes/Level.ts:${at.line}:${at.column}`);
    expect(failure).toContain(REASON);
    expect(failure).toContain("Fix: Give each block a width and a height above 0.");
    expect(failure).toContain("https://example.test/block-kit/api/errors#blocks-bad-block");
    expect(failure).not.toContain("[()]");
  });

  it("a data file stops the build", async () => {
    const at = placeOf(fixtureSource("src/data/level.ts"), "h: 0", 3);

    const { failure } = await built(openGame(), ["data/level"]);

    expect(failure).toContain(`src/data/level.ts:${at.line}:${at.column}`);
    expect(failure).toContain(REASON);
  });

  it("an unread argument says one line", async () => {
    const files = {
      "src/size.json": '{ "w": 4, "h": 0 }\n',
      "src/main-data.ts": `${IMPORT}import size from "./size.json";\nconst flat = { w: 4, h: 0 };\nblock(flat);\nblock(size);\n`,
    };
    const lines = [
      `[${UNIT}] not checked src/main-data.ts:4 (blocks:block): \`flat\`, a \`const\` that holds an object`,
      `[${UNIT}] not checked src/main-data.ts:5 (blocks:block): \`size\`, an import`,
    ];
    const run = async (engine: string, options: GwenPluginOptions) => {
      const root = openGame({
        ...files,
        "gwen.config.ts": `import kit from "block-kit/module";\nexport default { modules: [kit], ${engine} };\n`,
      });
      const { failure, lines: said } = await built(root, ["main-data"], options);
      return { failure, said };
    };

    expect({
      option: await run("", { debug: true }),
      config: await run("engine: { debug: true },", { optimizer: false }),
      none: await run("", {}),
      optimizerOnly: await run("", { optimizer: { debug: true } }),
    }).toEqual({
      option: { failure: "", said: lines },
      config: { failure: "", said: lines },
      none: { failure: "", said: [] },
      optimizerOnly: { failure: "", said: [] },
    });
  });

  it("a missing or spread argument is unread", async () => {
    const root = openGame({
      "src/none.ts": `${IMPORT}block();\n`,
      "src/spread.ts": `${IMPORT}const list: unknown[] = [];\nblock(...list);\n`,
      "src/before.ts":
        'import { place } from "block-kit";\nconst head: unknown[] = [];\nplace(...head, { w: 1, h: 0 });\n',
    });
    const { ask, lines } = await served(root, { debug: true });

    const answers = [await ask("src/none.ts"), await ask("src/spread.ts")];
    answers.push(await ask("src/before.ts"));

    expect(answers.map((answer) => answer.message)).toEqual(["", "", ""]);
    expect(lines).toEqual([
      `[${UNIT}] not checked src/none.ts:2 (blocks:block): no argument`,
      `[${UNIT}] not checked src/spread.ts:3 (blocks:block): a spread`,
      `[${UNIT}] not checked src/before.ts:3 (blocks:place): a spread`,
    ]);
  });

  it("the build says what the page says", async () => {
    const level = {
      blocks: [
        { w: 0, h: 2 },
        { w: 4, h: 0 },
      ],
    };
    const source =
      'import { defineLevel } from "block-kit";\nexport default defineLevel({ blocks: [{ w: 0, h: 2 }, { w: 4, h: 0 }] });\n';
    const at = placeOf(source, "w: 0", 3);
    const said = thrownByGame(level);

    const { failure, count } = await built(openGame({ "src/two.ts": source }), ["two"]);

    expect(said).toContain("A block has `w: 0`. A block has `h: 0`.");
    expect(failure).toContain(said);
    expect(failure).toContain(`src/two.ts:${at.line}:${at.column}`);
    expect(count).toBe(1);
  });

  it("only the ruled call is checked", async () => {
    const zero = "({ w: 4, h: 0 });\n";
    const found = {
      import: `${IMPORT}block${zero}`,
      alias: `import { block as tile } from "block-kit";\ntile${zero}`,
      namespace: `import * as kit from "block-kit";\nkit.block${zero}`,
      auto: `block${zero}`,
      virtual: `import { block } from "#gwen";\nblock${zero}`,
      named: `import { brick } from "./barrel/named";\nbrick${zero}`,
      star: `import { block } from "./barrel/star";\nblock${zero}`,
    };
    const left = {
      outer: `${IMPORT}block({ w: 1, h: 1 })${zero}`,
      shadow: `${IMPORT}export function f(block: (data: unknown) => void) {\n  block${zero}}\n`,
      package: `import { block } from "other-kit";\nblock${zero}`,
      local: `import { block } from "./barrel/own";\nblock${zero}`,
      otherStar: `import { block } from "./barrel/foreign";\nblock${zero}`,
      export: `import { other } from "block-kit";\nimport * as kit from "block-kit";\nother${zero}kit.other${zero}`,
    };
    const all = { ...found, ...left };
    const root = openGame({
      "src/barrel/named.ts": 'export { block as brick } from "block-kit";\n',
      "src/barrel/star.ts": 'export * from "block-kit";\n',
      "src/barrel/own.ts": "export function block(data: unknown) {\n  return data;\n}\n",
      "src/barrel/foreign.ts": 'export * from "other-kit";\n',
      ...OTHER_KIT,
      ...Object.fromEntries(Object.entries(all).map(([name, text]) => [`src/${name}.ts`, text])),
    });
    const { ask } = await served(root);

    const answers: Record<string, unknown> = {};
    for (const [name, text] of Object.entries(all)) {
      const { message, place } = await ask(`src/${name}.ts`);
      const at = placeOf(text, "h: 0", 3);
      const there = place?.line === at.line && place.column === at.column;
      if (message === "") answers[name] = "passes";
      else answers[name] = message.includes(REASON) && there ? "checked" : message;
    }

    expect(answers).toEqual({
      ...Object.fromEntries(Object.keys(found).map((name) => [name, "checked"])),
      ...Object.fromEntries(Object.keys(left).map((name) => [name, "passes"])),
    });
  });

  it("an empty or missing path is placed", async () => {
    const level = 'import { defineLevel } from "block-kit";\n';
    const cases = {
      // `raise([])`: the argument.
      argument: { text: `${IMPORT}block(0);\n`, at: "0" },
      field: { text: `${IMPORT}block({ w: 4 });\n`, at: "{ w" },
      nested: { text: `${level}defineLevel({ blocks: [{ w: 1 }] });\n`, at: "{ w" },
      list: { text: `${level}defineLevel({ name: "a" });\n`, at: "{ name" },
    };
    const root = openGame(
      Object.fromEntries(Object.entries(cases).map(([name, { text }]) => [`src/${name}.ts`, text])),
    );
    const { ask } = await served(root);

    const places: Record<string, unknown> = {};
    for (const name of Object.keys(cases)) places[name] = (await ask(`src/${name}.ts`)).place;

    expect(places).toEqual(
      Object.fromEntries(
        Object.entries(cases).map(([name, { text, at }]) => [name, placeOf(text, at)]),
      ),
    );
  });

  it("a plain throw is placed or wrapped", async () => {
    const gwenError = `${IMPORT}block({ fail: "gwen" });\n`;
    const root = openGame({
      "src/gwen.ts": gwenError,
      "src/plain.ts": `${IMPORT}block({ fail: "plain" });\n`,
    });
    const { ask } = await served(root);

    const own = await ask("src/gwen.ts");
    const plain = await ask("src/plain.ts");

    expect(own.message).toContain("The block refuses itself.");
    expect(own.message).toContain("(BLOCKS:BAD_BLOCK)");
    expect(own.message).not.toContain("VITE:TRANSFORM_UNIT_FAILED");
    expect(own.place).toEqual(placeOf(gwenError, "{ fail"));
    expect(plain.message).toContain("VITE:TRANSFORM_UNIT_FAILED");
    expect(plain.message).toContain(UNIT);
  });

  it("an async check that refuses stops the build", async () => {
    const names = ["awaited", "raised", "thrown"];
    const root = openReturning(names);
    const at = placeOf(returning("awaited"), "{ w");
    let stops: Record<string, unknown> = {};
    let failure = "";

    const unhandled = await unhandledOf(async () => {
      stops = await stopsOf(root, names);
      ({ failure } = await built(root, ["awaited"]));
    });

    expect(stops).toEqual(Object.fromEntries(names.map((name) => [name, refusedPromise(name)])));
    expect(failure).toContain(FAILED);
    expect(failure).toContain(PROMISE_LINE);
    expect(failure).toContain(`src/awaited.ts:${at.line}:${at.column}`);
    expect(unhandled).toEqual([]);
  });

  it("an async check that accepts stops the build", async () => {
    const thenables = ["promise", "object", "function", "refusing", "throwing"];
    const values = ["false", "null", "thenField"];
    const root = openReturning([...thenables, ...values]);
    const at = placeOf(returning("promise"), "{ w");
    let stops: Record<string, unknown> = {};
    let failure = "";

    const unhandled = await unhandledOf(async () => {
      stops = await stopsOf(root, [...thenables, ...values]);
      ({ failure } = await built(root, ["promise"]));
    });

    expect(stops).toEqual({
      ...Object.fromEntries(thenables.map((name) => [name, refusedPromise(name)])),
      ...Object.fromEntries(values.map((name) => [name, "passes"])),
    });
    expect(failure).toContain(FAILED);
    expect(failure).toContain(PROMISE_LINE);
    expect(failure).toContain(`src/promise.ts:${at.line}:${at.column}`);
    expect(unhandled).toEqual([]);
  });

  it("a thrown undefined stops the module", async () => {
    const root = openGame({ "src/nothing.ts": `${IMPORT}block({ fail: "undefined" });\n` });
    const { ask } = await served(root);

    const { message } = await ask("src/nothing.ts");

    expect(message).toContain(FAILED);
    expect(message).toContain(UNIT);
  });

  it("the cause of a kit error is kept", async () => {
    const root = openGame({
      "src/caused.ts": `${IMPORT}block({ fail: "caused" });\n`,
      "src/bare.ts": `${IMPORT}block({ fail: "gwen" });\n`,
    });
    const { ask } = await served(root);

    const caused = (await ask("src/caused.ts")).shown;
    const bare = (await ask("src/bare.ts")).shown;

    const cause = causeOf(caused);
    expect(cause instanceof Error ? cause.message : cause).toBe("the root cause");
    expect(bare).toBeInstanceOf(Error);
    expect(bare).not.toHaveProperty("cause");
  });

  it("another schema copy keeps its place", async () => {
    const raised = `${IMPORT}${FLAT}`;
    const thrown = `${IMPORT}block({ fail: "gwen" });\n`;
    const root = openGame({ "src/raised.ts": raised, "src/thrown.ts": thrown });
    // The kit reads its own copy of `@gwenjs/schema`, not the one of the build.
    const own = join(root, "node_modules/block-kit/node_modules/@gwenjs/schema");
    for (const entry of ["package.json", "dist"]) {
      cpSync(join(schema, entry), join(own, entry), { recursive: true });
    }
    const { ask } = await served(root);

    const first = await ask("src/raised.ts");
    const second = await ask("src/thrown.ts");

    expect(first.message).toContain(REASON);
    expect(first.message).toContain("(BLOCKS:BAD_BLOCK)");
    expect(first.message).not.toContain("VITE:TRANSFORM_UNIT_FAILED");
    expect(first.place).toEqual(placeOf(raised, "h: 0", 3));
    expect(second.message).toContain("The block refuses itself.");
    expect(second.message).not.toContain("VITE:TRANSFORM_UNIT_FAILED");
    expect(second.place).toEqual(placeOf(thrown, "{ fail"));
  });

  it("it checks without the optimizer", async () => {
    const right = `${IMPORT}block({ w: 4, h: 1 });\n`;
    const root = openGame({
      "src/flat.ts": `${IMPORT}${FLAT}`,
      "src/opted-out.ts": `// @gwen-no-optimize\n${IMPORT}${FLAT}`,
      "src/right.ts": right,
    });
    const { ask } = await served(root, { optimizer: false });

    expect((await ask("src/flat.ts")).message).toContain(REASON);
    expect((await ask("src/opted-out.ts")).message).toContain(REASON);
    expect((await ask("src/right.ts")).code).toMatch(/block\(\{\s*w: 4,\s*h: 1\s*\}\)/);
  });
});

describe("constant calls and the modules of the game", { timeout: TIMEOUT }, () => {
  const kit = 'import { defineGwenModule } from "@gwenjs/kit/module";\n';
  const rule = (name: string, check = "check() {}"): string =>
    `constantCalls: [{ name: "game:${name}", call: "block", from: "other-kit", argument: 0, ${check} }]`;
  const inline = (fields: string, more = ""): string =>
    `${kit}export default { modules: [defineGwenModule({ meta: { name: "game" }, ${fields}, setup() {} })], ${more} };\n`;

  it("only a rule adds the unit", async () => {
    const namesOf = async (files: Readonly<Record<string, string>>) =>
      (await served(openGame(files))).names();
    const bare = await namesOf({ "gwen.config.ts": "export default {};\n" });

    const names = {
      noRule: await namesOf({ "gwen.config.ts": inline("constantCalls: []") }),
      noCheck: await namesOf({ "gwen.config.ts": inline(rule("shape", "")) }),
      brought: await namesOf({
        "gwen.config.ts": `${kit}import blocks from "block-kit/module";\nexport default { modules: [defineGwenModule({ meta: { name: "game" }, modules: () => ({ blocks }), setup() {} })] };\n`,
      }),
      local: await namesOf({
        "gwen.config.ts": "export default {};\n",
        "src/modules/shape.ts": `${kit}export default defineGwenModule({ ${rule("local")}, meta: { name: "shape" }, setup() {} });\n`,
      }),
    };

    // The unit is one name more, the others are those of a game with no rule.
    const read = (list: readonly string[]) => ({
      unit: list.filter((name) => name === UNIT).length,
      others: list.filter((name) => name !== UNIT),
    });
    const without = { unit: 0, others: bare };
    const withUnit = { unit: 1, others: bare };
    expect(bare).not.toContain(UNIT);
    expect({
      noRule: read(names.noRule),
      noCheck: read(names.noCheck),
      brought: read(names.brought),
      local: read(names.local),
    }).toEqual({ noRule: without, noCheck: without, brought: withUnit, local: withUnit });
  });

  it("a restart takes the new rules", async () => {
    const config = (word: string, more = ""): string =>
      `import { GwenError } from "@gwenjs/schema";\n${inline(
        rule(
          word,
          `check(value, report) { report.raise([], new GwenError("GAME:${word.toUpperCase()}", "${word} rule")); }`,
        ),
        more,
      )}`;
    const none = "export default {};\n";
    const refused =
      'vite: { plugins: [{ name: "x", configResolved() { throw new Error("late"); } }] }';
    const files = Object.fromEntries(
      ["a", "b", "c", "d"].map((name) => [
        `src/${name}.ts`,
        `import { block } from "other-kit";\n${FLAT}`,
      ]),
    );
    // A package with no `./module`: a config with no rule can still import it.
    const root = openGame({
      ...files,
      ...OTHER_KIT,
      "gwen.config.ts": config("old"),
    });
    const { server, ask, errors, names } = await served(root);
    const rules = /(?:old|new|bad) rule/g;
    const said = async (file: string) => (await ask(file)).message.match(rules)?.[0] ?? "passes";

    const before = await said("src/a.ts");
    write(root, "gwen.config.ts", config("new"));
    await server.restart();
    const after = await said("src/b.ts");
    write(root, "gwen.config.ts", config("bad", refused));
    await server.restart();
    const kept = await said("src/c.ts");
    write(root, "gwen.config.ts", none);
    await server.restart();
    const dropped = await said("src/d.ts");

    expect(errors.join("\n")).toContain("late");
    expect({ before, after, kept, dropped, unit: names().includes(UNIT) }).toEqual({
      before: "old rule",
      after: "new rule",
      kept: "new rule",
      dropped: "passes",
      unit: false,
    });
  });
});
