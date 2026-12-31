/**
 * A wrong definer is found by reading the files (#2068): real files in a temp folder, and the
 * resolver of a real Vite server.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { GwenDefiner } from "@gwenjs/schema";
import type { Plugin, ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { findWrongDefiners, type DefinerDeps } from "../src/pipeline/definer-exports.js";
import { createServer } from "./isolated-server.js";

type Files = Readonly<Record<string, string>>;

const folders: string[] = [];
const servers: ViteDevServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function tempFolder(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "gwen-definer-exports-")));
  folders.push(folder);
  return folder;
}

function write(root: string, files: Files): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
}

/** A package of `node_modules`, ES modules, its entry at `main`. */
function installed(name: string, main: string, files: Files): Files {
  const manifest = JSON.stringify({ name, type: "module", exports: { ".": main } });
  const entries = Object.entries({ "package.json": manifest, ...files });
  return Object.fromEntries(entries.map(([file, text]) => [`node_modules/${name}/${file}`, text]));
}

/** A game of `files`, and the resolver of a Vite server on it. */
async function game(files: Files, plugins: (root: string) => Plugin[] = () => []) {
  const root = tempFolder();
  write(root, { "package.json": '{ "private": true, "type": "module" }\n', ...files });
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    server: { host: "127.0.0.1" },
    optimizeDeps: { noDiscovery: true },
    plugins: plugins(root),
  });
  servers.push(server);
  const deps: DefinerDeps = {
    importer: join(root, "gwen.config.ts"),
    resolve: (source, importer) =>
      server.environments.client.pluginContainer.resolveId(source, importer),
  };
  return { root, deps };
}

function definer(call: string, from = "./src/kit"): GwenDefiner {
  return { call, from, makes: "actor" };
}

/** What is said of a definer whose `call` is not exported. */
function absent(wrong: GwenDefiner) {
  const reason = expect.stringContaining(`does not export ${JSON.stringify(wrong.call)}`);
  return { definer: wrong, reason };
}

describe("findWrongDefiners", () => {
  it("reports absent names", async () => {
    const { deps } = await game({ "src/kit.ts": "export const defineLevel = () => {};\n" });
    const typo = definer("defineLevl");
    const missing = definer("defineLevel", "no-such-kit");
    const lost = definer("defineLevel", "./src/nowhere");

    const wrong = await findWrongDefiners([definer("defineLevel"), typo, missing, lost], deps);

    const nothing = expect.stringContaining("resolves to nothing");
    expect(wrong).toStrictEqual([
      absent(typo),
      { definer: missing, reason: nothing },
      { definer: lost, reason: nothing },
    ]);
  });

  it("finds each export form", async () => {
    const { deps } = await game({
      "src/kit.ts": `
        import * as whole from "./other";
        import { far } from "./other";
        export const c1 = 1;
        export let l1 = 1;
        export var v1 = 1;
        export const { d1, o: { d2 }, ...d3 } = make();
        export const [d4, , d5 = 1, ...d6] = make();
        export function f1() {}
        export class K1 {}
        export enum E1 { A }
        const x = 1;
        export { x as renamed, x as "quoted name" };
        export * as ns1 from "./other";
        export { whole };
        export default function () {}
        export { far as again };
        export { deep as byName } from "./one";
        export * from "./one";
      `,
      "src/one.ts": 'export { deep } from "./two";\nexport * from "./two";\n',
      "src/two.ts": "export const deep = 1,\n  starred = 1;\nexport default 1;\n",
      "src/other.ts": "export const far = 1;\n",
      "src/value.ts": 'import { far } from "./other";\nexport default far;\n',
      "src/starred.ts": 'export * from "./two";\n',
      "src/assigned.ts": 'import "./other";\nexport = make;\n',
      "src/alias.ts": "export import kept = A.b;\n",
    });
    const names =
      "c1 l1 v1 d1 d2 d3 d4 d5 d6 f1 K1 E1 renamed ns1 whole default again byName deep starred";
    const found = [
      ...names.split(" ").map((name) => definer(name)),
      definer("quoted name"),
      definer("default", "./src/value"),
      // A form not understood: nothing is said.
      definer("nope", "./src/assigned"),
      definer("nope", "./src/alias"),
    ];
    const typo = definer("nope");
    // `export *` never gives `default`.
    const starred = definer("default", "./src/starred");

    const wrong = await findWrongDefiners([...found, typo, starred], deps);

    expect(wrong).toStrictEqual([absent(typo), absent(starred)]);
  });

  it("reads node_modules", async () => {
    // A dev server adds its version query to a file of a package.
    const versioned = (root: string): Plugin => ({
      name: "test:versioned",
      resolveId(source) {
        if (source !== "versioned-kit") return undefined;
        return `${join(root, "node_modules/tint-kit/dist/zones.js")}?v=0f1e2d3c`;
      },
    });
    const { deps } = await game(
      installed("tint-kit", "./dist/index.js", {
        "dist/index.js": `
          import { _ as actor } from "./actor.js";
          export { _ as defineLevel } from "./level.js";
          export { actor as defineActor };
          export * from "./zones.js";
          function _() {}
          export { _ as defineSystem };
        `,
        "dist/actor.js": "function make() {}\nexport { make as _ };\n",
        "dist/level.js": "export function _() {}\n",
        "dist/zones.js": "export const defineZone = () => {};\n",
      }),
      (root) => [versioned(root)],
    );
    const found = ["defineLevel", "defineActor", "defineSystem", "defineZone"].map((name) =>
      definer(name, "tint-kit"),
    );
    const typo = definer("defineLevl", "tint-kit");
    const zone = definer("defineZon", "versioned-kit");

    const wrong = await findWrongDefiners([...found, typo, zone], deps);

    expect(wrong).toStrictEqual([absent(typo), absent(zone)]);
  });

  it("takes no type", async () => {
    const kit = tempFolder();
    write(kit, {
      "package.json": '{ "name": "linked-kit", "type": "module", "exports": "./src/index.ts" }\n',
      "src/index.ts": `
        import type { Imported } from "./values";
        import { type Inline } from "./values";
        interface Local {}
        declare function ambient(): void;
        export type * from "./more";
        export * from "./types";
        export interface defineShape {}
        export type defineKind = string;
        export declare function defineGhost(): void;
        export declare const defineMirage: number;
        export declare namespace Space {}
        export { Local, ambient, Imported, Inline };
        export { OnlyType, AlsoDeclared } from "./types";
        export type { real } from "./values";
        interface defineMix {}
        const defineMix = () => {};
        export { defineMix };
        export function defineLevel(name: string): void;
        export function defineLevel(name: unknown) {}
        export interface defineBoth {}
        export const defineBoth = () => {};
      `,
      "src/types.ts": `
        export interface OnlyType {}
        export declare class AlsoDeclared {}
      `,
      "src/values.ts": "export const Imported = 1,\n  Inline = 1,\n  real = 1;\n",
      "src/more.ts": "export const hidden = () => {};\n",
    });
    const { root, deps } = await game({});
    mkdirSync(join(root, "node_modules"), { recursive: true });
    symlinkSync(kit, join(root, "node_modules", "linked-kit"), "dir");
    const functions = ["defineLevel", "defineBoth", "defineMix"].map((name) =>
      definer(name, "linked-kit"),
    );
    const types = [
      "defineShape defineKind defineGhost defineMirage Space Local",
      "ambient Imported Inline OnlyType AlsoDeclared real hidden",
    ]
      .flatMap((line) => line.split(" "))
      .map((name) => definer(name, "linked-kit"));

    const wrong = await findWrongDefiners([...functions, ...types], deps);

    expect(wrong).toStrictEqual(types.map(absent));
  });

  it("skips an unreadable module", async () => {
    const answers = (root: string): Plugin => ({
      name: "test:answers",
      resolveId(source) {
        if (source === "outer-kit") return { id: join(root, "src/plain.ts"), external: true };
        if (source === "virtual-kit") return "\0virtual-kit.js";
        if (source === "gone-kit") return join(root, "src/gone.ts");
        return undefined;
      },
    });
    const { deps } = await game(
      {
        "src/plain.ts": "export const here = 1;\n",
        "src/view.vue": "export const here = 1;\n",
        "src/broken.ts": "export const = ;\n",
        "src/common.js": "module.exports = { here: 1 };\n",
      },
      (root) => [answers(root)],
    );
    const unread = [
      "outer-kit",
      "virtual-kit",
      "gone-kit",
      "./src/plain.ts?raw",
      "./src/plain.ts?v=1&raw",
      "./src/view.vue",
      "./src/broken",
      "./src/common",
    ].map((from) => definer("nope", from));
    const typo = definer("nope", "./src/plain");

    const wrong = await findWrongDefiners([...unread, typo], deps);

    expect(wrong).toStrictEqual([absent(typo)]);
  });

  it("skips an unfollowed source", async () => {
    const outer = (root: string): Plugin => ({
      name: "test:outer",
      resolveId(source) {
        if (source !== "outer-kit") return undefined;
        return { id: join(root, "src/plain.ts"), external: true };
      },
    });
    const sources = ["no-such-kit", "outer-kit", "./common.js"];
    const files = sources.flatMap((source, index) => [
      [`src/star${index}.ts`, `export * from "${source}";\nexport const here = 1;\n`],
      [`src/name${index}.ts`, `export { a as made } from "${source}";\n`],
      [`src/again${index}.ts`, `import { a } from "${source}";\nexport { a as made };\n`],
    ]);
    const { deps } = await game(
      {
        ...Object.fromEntries(files),
        "src/plain.ts": "export const here = 1;\n",
        "src/common.js": "module.exports = { a: 1 };\n",
      },
      (root) => [outer(root)],
    );
    const unfollowed = sources.flatMap((_, index) =>
      [`star${index}`, `name${index}`, `again${index}`].map((file) =>
        definer("made", `./src/${file}`),
      ),
    );
    const typo = definer("nope", "./src/name0");

    const wrong = await findWrongDefiners([...unfollowed, typo], deps);

    expect(wrong).toStrictEqual([absent(typo)]);
  });

  it("survives a throwing resolver", async () => {
    const bomb: Plugin = {
      name: "test:bomb",
      resolveId(source) {
        if (source === "bomb-kit") throw new Error("no resolution");
        return undefined;
      },
    };
    const { deps } = await game(
      {
        "src/kit.ts": "export const here = 1;\n",
        "src/behind.ts": 'export * from "bomb-kit";\n',
      },
      () => [bomb],
    );
    const thrown = [definer("made", "bomb-kit"), definer("made", "./src/behind")];
    const typo = definer("nope");

    const wrong = await findWrongDefiners([...thrown, typo], deps);

    expect(wrong).toStrictEqual([absent(typo)]);
  });

  it("ends on cycles", async () => {
    const { deps } = await game({
      "src/a.ts": 'export * from "./b";\nexport const inA = 1;\n',
      "src/b.ts": 'export * from "./a";\nexport const inB = 1;\n',
      "src/c.ts": 'export { x as made } from "./d";\nexport const z = () => {};\n',
      "src/d.ts": 'export { z as x } from "./c";\n',
      "src/e.ts": 'export { x } from "./f";\n',
      "src/f.ts": 'export { x } from "./e";\n',
      "src/g.ts": 'export { x as made } from "./h";\n',
      "src/h.ts": 'export { gone as x } from "./g";\n',
      // Two paths to one name are no cycle.
      "src/types.ts": "export interface Shape {}\n",
      "src/b1.ts": 'export { Shape } from "./types";\n',
      "src/b2.ts": 'export { Shape } from "./types";\n',
      "src/twice.ts": 'export * from "./b1";\nexport * from "./b2";\n',
      "src/direct.ts": 'export * from "./types";\nexport * from "./b2";\n',
    });
    const found = [
      definer("inA", "./src/a"),
      definer("inB", "./src/a"),
      definer("inA", "./src/b"),
      definer("made", "./src/c"),
      definer("x", "./src/e"),
    ];
    const typo = definer("nope", "./src/a");
    // The chain comes back to `g` for a name `g` does not have.
    const gone = definer("made", "./src/g");
    const shapes = [definer("Shape", "./src/twice"), definer("Shape", "./src/direct")];

    const wrong = await findWrongDefiners([...found, typo, gone, ...shapes], deps);

    expect(wrong).toStrictEqual([absent(typo), absent(gone), ...shapes.map(absent)]);
  });

  it("lists few exports", async () => {
    const constants = (from: number, to: number): string =>
      Array.from({ length: to - from }, (_, index) => `export const n${from + index} = 1;\n`).join(
        "",
      );
    const { deps } = await game({
      "src/big.ts": `${constants(0, 100)}export * from "./more";\n`,
      // `n0` again: it counts once, and `default` is not behind a star.
      "src/more.ts": `${constants(100, 200)}export const n0 = 1;\nexport default 1;\n`,
      "src/typed.ts": 'export { Shape } from "./shape";\n',
      "src/shape.ts": "export interface Shape {}\n",
      "src/ten.ts": constants(0, 10),
      "src/empty.ts": "export {};\n",
    });
    const big = definer("nope", "./src/big");
    const ten = definer("nope", "./src/ten");
    const empty = definer("nope", "./src/empty");
    // A type is no function: the list does not name it either.
    const typed = definer("Shape", "./src/typed");

    const wrong = await findWrongDefiners([big, ten, empty, typed], deps);

    const first = Array.from({ length: 10 }, (_, index) => `"n${index}"`).join(", ");
    expect(wrong).toStrictEqual([
      {
        definer: big,
        reason: `"./src/big" does not export "nope". It exports ${first} and 190 more.`,
      },
      { definer: ten, reason: `"./src/ten" does not export "nope". It exports ${first}.` },
      { definer: empty, reason: '"./src/empty" does not export "nope". It exports nothing.' },
      { definer: typed, reason: '"./src/typed" does not export "Shape". It exports nothing.' },
    ]);
  });

  it("reads a file once", async () => {
    const { root, deps } = await game({
      "src/kit.ts": 'export * from "./deep";\n',
      "src/deep.ts": "export const first = 1,\n  second = 1;\n",
    });
    let resolved = 0;
    // The file changes on disk before the second definer: a second read would see it.
    const changing: DefinerDeps = {
      importer: deps.importer,
      resolve: (source, importer) => {
        if (source === "./src/kit" && ++resolved === 2) {
          write(root, { "src/kit.ts": "export const other = 1;\n" });
          write(root, { "src/deep.ts": "export const other = 1;\n" });
        }
        return deps.resolve(source, importer);
      },
    };
    const typo = definer("nope");

    const wrong = await findWrongDefiners([definer("first"), definer("second"), typo], changing);

    expect(wrong).toStrictEqual([absent(typo)]);
  });
});
