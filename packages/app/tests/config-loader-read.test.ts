/** A fresh load reads a saved `.js`, `.mjs` or `.cjs` config again (#2368). */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadRawGwenConfig } from "../src/config-loader.js";
import { changedSinceRead, importUserFile } from "../src/two-step-import.js";

const KIT_RUN = "gwen-test:kit-run";
const folders: string[] = [];
/** The kits evaluated, in order. */
const runs: string[] = [];
const noteRun = (name: string): void => {
  runs.push(name);
};

beforeEach(() => {
  runs.length = 0;
  process.on(KIT_RUN, noteRun);
});

afterEach(() => {
  process.off(KIT_RUN, noteRun);
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function folder(): string {
  const made = realpathSync(mkdtempSync(join(tmpdir(), "gwen-cfg-read-")));
  folders.push(made);
  return made;
}

function write(root: string, files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
}

/** A game with these files. `type`: the `type` of its `package.json`, none when empty. */
function game(files: Record<string, string>, type = "module"): string {
  const root = folder();
  const manifest = type === "" ? { name: "game" } : { name: "game", type };
  write(root, { "package.json": JSON.stringify(manifest), ...files });
  return root;
}

/** Links a package of this repository, or a folder outside the game, as `node_modules/<name>`. */
function link(root: string, name: string, target: string): void {
  mkdirSync(dirname(join(root, "node_modules", name)), { recursive: true });
  symlinkSync(target, join(root, "node_modules", name), "dir");
}

// The two packages a game links: this one, and its workspace dependency.
const APP = resolve(import.meta.dirname, "..");
const KIT = resolve(import.meta.dirname, "../../kit");

/** A line of a kit: tells each time the kit `name` is evaluated. */
const count = (name: string): string => `process.emit("${KIT_RUN}", "${name}");`;

const ESM_KIT = {
  "node_modules/esm-kit/package.json": '{"name":"esm-kit","type":"module","exports":"./i.js"}',
  "node_modules/esm-kit/i.js": `${count("esm-kit")}\nexport const mark = () => "esm";\n`,
};

const CJS_KIT = {
  "node_modules/cjs-kit/package.json": '{"name":"cjs-kit","main":"./i.js"}',
  "node_modules/cjs-kit/i.js": `${count("cjs-kit")}\nexports.mark = () => "cjs";\n`,
};

/** The config of `root` as a load gives it, each value open to a read. */
async function read(root: string, fresh: boolean): Promise<Record<string, unknown>> {
  const { config } = await loadRawGwenConfig(root, { fresh });
  return Object.fromEntries(Object.entries(config));
}

/** `value` with its `url` without the query: the address of a file read again ends with one. */
const plain = (value: Record<string, unknown>): Record<string, unknown> =>
  "url" in value ? { ...value, url: String(value["url"]).split("?")[0] } : value;

describe("the read of the config", () => {
  it("first load by node", async () => {
    // jiti would give `require`: Node has none in an ES module.
    const config = (a: number): string =>
      `export default { a: ${a}, url: import.meta.url, byNode: typeof require === "undefined" };\n`;
    const root = game({ "gwen.config.mjs": config(1) });
    const file = join(root, "gwen.config.mjs");
    const address = pathToFileURL(file).href;
    // By Node, at the plain address. Nothing saved: no other read.
    const first = { a: 1, url: address, byNode: true };
    expect(await read(root, false)).toEqual(first);
    expect(await read(root, false)).toEqual(first);
    writeFileSync(file, config(2));
    expect(await read(root, true)).toMatchObject({ a: 2 });
  });

  it("mjs read again", async () => {
    const config = (a: number): string =>
      [
        'import { mark } from "esm-kit";',
        'import { defineGwenModule } from "@gwenjs/kit/module";',
        'import { GwenConfigLoadError } from "@gwenjs/app/resolve";',
        `const a = await Promise.resolve(${a});`,
        "const { url, filename, dirname } = import.meta;",
        "export default { a, url, filename, dirname, mark, defineGwenModule, GwenConfigLoadError };",
        "",
      ].join("\n");
    const root = game({ "gwen.config.mjs": config(1), ...ESM_KIT });
    link(root, "@gwenjs/kit", KIT);
    link(root, "@gwenjs/app", APP);
    const first = await read(root, false);
    writeFileSync(join(root, "gwen.config.mjs"), config(2));
    const again = await read(root, true);
    expect(plain(again)).toEqual({ ...plain(first), a: 2 });
    expect(again["url"]).toMatch(/gwen\.config\.mjs\?gwen-read=/);
    for (const key of ["mark", "defineGwenModule", "GwenConfigLoadError"]) {
      expect(again[key], key).toBe(first[key]);
    }
    expect(runs).toEqual(["esm-kit"]);
  });

  it("js read again", async () => {
    const esm = (a: number): string =>
      `import { mark } from "esm-kit";\nexport default { a: ${a}, url: import.meta.url, mark };\n`;
    const cjs = (a: number): string =>
      `#!/usr/bin/env node\nconst { mark } = require("cjs-kit");\nconst v = require("./local.js");\nmodule.exports = { a: ${a}, v, file: __filename, mark };\n`;
    const marked = (a: number): string => `exports.default = { a: ${a} };\n`;
    const shapes = [
      ["module", esm],
      ["", esm],
      ["", cjs],
      ["commonjs", cjs],
      ["", marked],
    ] as const;
    for (const [type, config] of shapes) {
      const local = "module.exports = 1;\n";
      const root = game({ "gwen.config.js": config(1), ...ESM_KIT, ...CJS_KIT }, type);
      if (config === cjs) write(root, { "local.js": local });
      const first = await read(root, false);
      writeFileSync(join(root, "gwen.config.js"), config(2));
      if (config === cjs) write(root, { "local.js": "module.exports = 2;\n" });
      const again = await read(root, true);
      expect(plain(again), `${type} ${config.name}`).toEqual({
        ...plain(first),
        a: 2,
        ...(config === cjs ? { v: 2 } : {}),
      });
      expect(again["mark"]).toBe(first["mark"]);
    }
  });

  it("cjs ESM kit once", async () => {
    const config = (a: number): string =>
      [
        'const esm = require("esm-kit");',
        'const cjs = require("cjs-kit");',
        'const v = require("./local.cjs");',
        `module.exports = { a: ${a}, v, esm: esm.mark, cjs: cjs.mark };`,
        "",
      ].join("\n");
    const root = game({
      "gwen.config.cjs": config(1),
      "local.cjs": "module.exports = 1;\n",
      ...ESM_KIT,
      ...CJS_KIT,
    });
    const first = await read(root, false);
    for (const value of [2, 3]) {
      write(root, {
        "gwen.config.cjs": config(value),
        "local.cjs": `module.exports = ${value};\n`,
      });
      const again = read(root, true);
      await expect(again).resolves.toMatchObject({ a: value, v: value });
      expect((await again)["esm"]).toBe(first["esm"]);
      expect((await again)["cjs"]).toBe(first["cjs"]);
    }
    expect(runs).toEqual(["esm-kit", "cjs-kit"]);
  });

  it("linked kit and cycle", async () => {
    const outside = folder();
    write(outside, {
      "package.json": '{"name":"linked-kit","main":"./i.js"}',
      "i.js": `${count("linked-kit")}\nexports.mark = () => "linked";\n`,
    });
    const one = (v: number): string =>
      `exports.one = ${v};\nexports.two = require("./two.cjs").two;\n`;
    const two = (v: number): string => `require("./one.cjs");\nexports.two = ${v};\n`;
    const config = [
      'const { mark } = require("linked-kit");',
      'const { one, two } = require("./lib/one.cjs");',
      "module.exports = { one, two, mark };",
      "",
    ].join("\n");
    const root = game({
      "gwen.config.cjs": config,
      "lib/one.cjs": one(1),
      "lib/two.cjs": two(1),
    });
    link(root, "linked-kit", outside);
    const first = await read(root, false);
    for (const value of [2, 3]) {
      write(root, { "lib/one.cjs": one(value), "lib/two.cjs": two(value) });
      const again = read(root, true);
      await expect(again).resolves.toMatchObject({ one: value, two: value });
      expect((await again)["mark"]).toBe(first["mark"]);
    }
    expect(runs).toEqual(["linked-kit"]);
  });

  it("linked ts kit read again", async () => {
    const outside = folder();
    // An import of a `.json` with no attribute: Node refuses it, jiti reads the entry.
    const entry = 'import data from "./data.json";\nexport const value: number = data.value;\n';
    write(outside, {
      "package.json": '{"name":"ts-kit","type":"module"}',
      "i.ts": entry,
      "data.json": '{"value":1}',
    });
    const root = game({ "gwen.config.mjs": "export default { a: 1 };\n" });
    const kit = (): Promise<unknown> => importUserFile(join(outside, "i.ts"), (told) => told);
    expect(await read(root, false)).toEqual({ a: 1 });
    expect(await kit()).toMatchObject({ value: 1 });
    write(outside, { "data.json": '{"value":2}' });
    writeFileSync(join(root, "gwen.config.mjs"), "export default { a: 2 };\n");
    // The fresh load of the config is what has jiti read the entry again.
    expect(await read(root, true)).toEqual({ a: 2 });
    expect(await kit()).toMatchObject({ value: 2 });
  });

  it("broken saves", async () => {
    for (const ext of ["mjs", "cjs", "js"]) {
      const head = ext === "mjs" ? "export default" : "module.exports =";
      const name = `gwen.config.${ext}`;
      const local = ext === "mjs" ? "" : 'const v = require("./local.cjs");\n';
      const config = (a: number): string =>
        `${local}${head} { a: ${a}${local === "" ? "" : ", v"} };\n`;
      // `.js` with no `type`: CommonJS, whatever a broken save says of it.
      const root = game({ [name]: config(1), "local.cjs": "module.exports = 1;\n" }, "");
      const file = join(root, name);
      await read(root, false);
      writeFileSync(file, `const a = 1;\n${head} {\n`);
      await expect(read(root, true), ext).rejects.toThrow(
        new RegExp(`gwen\\.config\\.${ext}:[23]`),
      );
      write(root, { [name]: config(2), "local.cjs": "module.exports = 2;\n" });
      expect(await read(root, true), ext).toEqual(ext === "mjs" ? { a: 2 } : { a: 2, v: 2 });
      if (ext === "mjs") continue;
      // A local file that only a failed read loaded is read again too.
      write(root, {
        [name]: 'require("./late.cjs");\nthrow new Error("late");\n',
        "late.cjs": "module.exports = 1;\n",
      });
      await expect(read(root, true), ext).rejects.toThrow("late");
      write(root, {
        [name]: 'module.exports = { v: require("./late.cjs") };\n',
        "late.cjs": "module.exports = 2;\n",
      });
      expect(await read(root, true), ext).toEqual({ v: 2 });
    }
  });

  it("local ES files", async () => {
    const outside = folder();
    const linked = { "package.json": '{"name":"linked-esm","type":"module","exports":"./i.js"}' };
    write(outside, { ...linked, "i.js": "export const v = 1;\n" });
    const files = (v: number): Record<string, string> => ({
      "gwen.config.mjs": [
        'import { defineGwenModule } from "@gwenjs/kit/module";',
        'import { mark } from "esm-kit";',
        'import { v as linked } from "linked-esm";',
        'import { levels, deep } from "./levels.mjs";',
        'import shared from "./shared.cjs";',
        'import asks from "./asks.cjs";',
        'const late = () => import("./late.mjs").then((module) => module.late);',
        `export default { a: ${v}, levels, deep, shared, asks, late, linked, mark, defineGwenModule };`,
        "",
      ].join("\n"),
      // The two import each other.
      "levels.mjs": `export { deep } from "./deep.mjs";\nexport const levels = ${v};\n`,
      "deep.mjs": `import "./levels.mjs";\nexport const deep = ${v};\n`,
      "shared.cjs": `module.exports = ${v};\n`,
      "late.mjs": `export const late = ${v};\n`,
      // An ES file that a CommonJS file requires: Node has no other address for it.
      "asks.cjs": 'module.exports = require("./asked.js").v;\n',
      "asked.js": `export const v = ${v};\n`,
    });
    const root = game({ ...files(1), ...ESM_KIT });
    link(root, "@gwenjs/kit", KIT);
    link(root, "linked-esm", outside);
    const late = async (config: Record<string, unknown>): Promise<unknown> => {
      const call = config["late"];
      return typeof call === "function" ? call() : undefined;
    };
    const first = await read(root, false);
    expect(await late(first)).toBe(1);
    write(root, files(2));
    write(outside, { "i.js": "export const v = 2;\n" });
    const again = await read(root, true);
    expect(again).toMatchObject({ a: 2, levels: 2, deep: 2, shared: 2, linked: 1, asks: 1 });
    // Asked after the read: its file is still one of the game.
    expect(await late(again)).toBe(2);
    expect(again["mark"]).toBe(first["mark"]);
    expect(again["defineGwenModule"]).toBe(first["defineGwenModule"]);
    expect(runs).toEqual(["esm-kit"]);
    // The line of a reload names the two files that stay old, and no file read again.
    const here = (file: string): boolean => file.startsWith(root) || file.startsWith(outside);
    const stale = [join(outside, "i.js"), join(root, "asked.js")];
    expect(changedSinceRead().filter(here).sort()).toEqual(stale.sort());
  });

  it("sub-folder of type module", async () => {
    const files = (v: number): Record<string, string> => ({
      "gwen.config.mjs": `import { v } from "./sub/levels.js";\nexport default { a: ${v}, v };\n`,
      "sub/levels.js": `export const v = ${v};\n`,
    });
    const root = game({ ...files(1), "sub/package.json": '{"type":"module"}' }, "");
    expect(await read(root, false)).toEqual({ a: 1, v: 1 });
    write(root, files(2));
    expect(await read(root, true)).toEqual({ a: 2, v: 2 });
  });

  it("no package.json", async () => {
    const files = (v: number): Record<string, string> => ({
      "gwen.config.mjs": `import { v } from "./levels.mjs";\nexport default { a: ${v}, v };\n`,
      "levels.mjs": `export const v = ${v};\n`,
    });
    const root = folder();
    write(root, files(1));
    expect(await read(root, false)).toEqual({ a: 1, v: 1 });
    write(root, files(2));
    expect(await read(root, true)).toEqual({ a: 2, v: 2 });
  });

  it("developer query", async () => {
    const files = (v: number): Record<string, string> => ({
      "gwen.config.mjs": [
        'import { levels, deep } from "./levels.mjs?dev";',
        `export default { a: ${v}, levels, deep };`,
        "",
      ].join("\n"),
      "levels.mjs": `export { deep } from "./deep.mjs";\nexport const levels = [${v}, import.meta.url];\n`,
      "deep.mjs": `export const deep = [${v}, import.meta.url];\n`,
    });
    const root = game(files(1));
    await read(root, false);
    write(root, files(2));
    const again = await read(root, true);
    // The `?dev` of the developer stays on its file, and is not handed down.
    expect(again["levels"]).toEqual([
      2,
      expect.stringMatching(/levels\.mjs\?dev&gwen-read=[^&]+$/),
    ]);
    expect(again["deep"]).toEqual([2, expect.stringMatching(/deep\.mjs\?gwen-read=[^&]+$/)]);
  });

  it("cjs reexport", async () => {
    // The shape that an `import` alone gives empty on Node 26, once the file left the cache.
    for (const name of ["gwen.config.cjs", "gwen.config.mjs"]) {
      const head = name.endsWith("cjs")
        ? "module.exports = "
        : 'import shared from "./shared.cjs";\nexport default ';
      const value = name.endsWith("cjs") ? 'require("./shared.cjs")' : "shared";
      const files = (v: number): Record<string, string> => ({
        [name]: `${head}{ v: ${value} };\n`,
        "shared.cjs": 'module.exports = { deep: require("./deep.cjs") };\n',
        "deep.cjs": `module.exports = ${v};\n`,
      });
      const root = game(files(1));
      await read(root, false);
      for (const v of [2, 3]) {
        write(root, files(v));
        await expect(read(root, true), name).resolves.toEqual({ v: { deep: v } });
      }
      write(root, { [name]: `${head}{\n` });
      await expect(read(root, true), name).rejects.toThrow(name);
      write(root, files(4));
      await expect(read(root, true), name).resolves.toEqual({ v: { deep: 4 } });
    }
  });

  it("two games, odd path", async () => {
    const outer = join(folder(), "a game #?% b");
    const inner = join(outer, "examples/inner");
    const one = (v: number): Record<string, string> => ({
      "gwen.config.mjs": [
        'import { v } from "./levels.mjs";',
        'import other from "./examples/inner/local.cjs";',
        `export default { a: ${v}, v, other };`,
        "",
      ].join("\n"),
      "levels.mjs": `export const v = ${v};\n`,
    });
    const two = (v: number): Record<string, string> => ({
      "gwen.config.cjs": `module.exports = { a: ${v}, v: require("./local.cjs") };\n`,
      "local.cjs": `module.exports = ${v};\n`,
    });
    write(outer, { "package.json": '{"name":"outer"}', ...one(1) });
    write(inner, { "package.json": '{"name":"inner"}', ...two(1) });
    expect(await read(inner, false)).toEqual({ a: 1, v: 1 });
    expect(await read(outer, false)).toEqual({ a: 1, v: 1, other: 1 });
    write(outer, one(2));
    write(inner, two(2));
    // The file of the other game stays the one Node holds.
    await expect(read(outer, true)).resolves.toEqual({ a: 2, v: 2, other: 1 });
    await expect(read(inner, true)).resolves.toEqual({ a: 2, v: 2 });
  });

  it("jiti after node", async () => {
    // `__dirname` in an ES module: Node refuses it, jiti gives it. The first text, Node reads: it
    // holds the two files at their plain address.
    const files = (v: number, folder: string): Record<string, string> => ({
      "gwen.config.mjs": [
        'import { mark } from "esm-kit";',
        'import { v } from "./levels.mjs";',
        `export default { a: ${v}, v, folder: ${folder}, mark };`,
        "",
      ].join("\n"),
      "levels.mjs": `export const v = ${v};\n`,
    });
    const root = game({ ...files(1, '""'), ...ESM_KIT });
    const first = await read(root, false);
    expect(first).toMatchObject({ a: 1, v: 1, folder: "" });
    write(root, files(2, "__dirname"));
    const again = await read(root, true);
    expect(again).toMatchObject({ a: 2, v: 2, folder: root });
    expect(again["mark"]).toBe(first["mark"]);
    expect(runs).toEqual(["esm-kit"]);
  });

  it("throwing config", async () => {
    const root = game({ "gwen.config.mjs": "export default { a: 1 };\n" });
    await read(root, false);
    write(root, {
      "gwen.config.mjs": `${count("config")}\nconst a = 2;\nthrow new Error(\`boom \${a}\`);\nexport default {};\n`,
    });
    const error: unknown = await read(root, true).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toMatchObject({ message: expect.stringContaining("boom 2") });
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.stack : "";
    expect(cause).toMatch(/gwen\.config\.mjs[^\n]*:3:/);
    // Node runs it, then jiti.
    expect(runs).toEqual(["config", "config"]);
  });

  it("unused broken file", async () => {
    const config = (a: number, head: string): string =>
      `${head}export default { a: ${a}, byNode: typeof require === "undefined" };\n`;
    const root = game({
      "gwen.config.mjs": config(1, 'import "./extra.cjs";\n'),
      "extra.cjs": "module.exports = 1;\n",
    });
    expect(await read(root, false)).toEqual({ a: 1, byNode: true });
    // The saved config takes the file no more: broken, it must not send the read to jiti.
    write(root, { "gwen.config.mjs": config(2, ""), "extra.cjs": 'throw new Error("unused");\n' });
    await expect(read(root, true)).resolves.toEqual({ a: 2, byNode: true });
  });

  it("not fresh but saved", async () => {
    // With no extension, an import is one that a hook reads for Node.
    for (const local of ["", 'import { v } from "./levels";\n']) {
      const config = (a: number): string =>
        `${local}export default { a: ${a}${local === "" ? "" : ", v"} };\n`;
      const value = (a: number) => (local === "" ? { a } : { a, v: 1 });
      const root = game({ "gwen.config.mjs": config(1), "levels.mjs": "export const v = 1;\n" });
      expect(await read(root, false)).toEqual(value(1));
      write(root, { "gwen.config.mjs": config(2) });
      await expect(read(root, false)).resolves.toEqual(value(2));
      // The plain address holds the first text for good.
      expect(await read(root, false)).toEqual(value(2));
    }
  });
});
