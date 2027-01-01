/**
 * The types of the contract entries (`#gwen/<entry>`) in a game: `prepare` writes them, and a
 * real `tsc` reads them before any build. Each game is a folder outside the repository, so it
 * resolves only the packages linked in its own `node_modules`.
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";
import type { GwenModuleEntry } from "../src/types.js";

const require = createRequire(import.meta.url);
const tsc = path.join(path.dirname(require.resolve("typescript/package.json")), "bin", "tsc");
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schemaRoot = path.resolve(appRoot, "../schema");

/** A game that uses both entries, gets one colour wrong and one name wrong. */
const SOURCES: Readonly<Record<string, string>> = {
  "src/good.ts": [
    'import { useHudText } from "#gwen/hud";',
    'import { useBox } from "#gwen/visual";',
    "type IsAny<T> = 0 extends 1 & T ? true : false;",
    "export const boxIsAny: IsAny<typeof useBox> = false;",
    "export const hudIsAny: IsAny<typeof useHudText> = false;",
    'useBox({ w: 1, h: 1, color: "#fff" }).set({ color: "#102030" });',
    'useHudText("score", "top-left").set("1");',
  ].join("\n"),
  "src/bad-colour.ts": [
    'import { useBox } from "#gwen/visual";',
    'useBox({ w: 1, h: 1, color: "#ggg" });',
  ].join("\n"),
  "src/unknown.ts": [
    'import { useNothing } from "#gwen/visual";',
    "export const nothing = useNothing;",
  ].join("\n"),
};

/** A game that uses `#gwen/backdrop` and gets one `repeat` wrong. */
const BACKDROP_SOURCES: Readonly<Record<string, string>> = {
  "src/good.ts": [
    'import { useScenery, useTiles } from "#gwen/backdrop";',
    "type IsAny<T> = 0 extends 1 & T ? true : false;",
    "export const tilesIsAny: IsAny<typeof useTiles> = false;",
    "export const sceneryIsAny: IsAny<typeof useScenery> = false;",
    'declare const image: Parameters<typeof useScenery>[0]["image"];',
    "useScenery({ image, parallax: [0.5, 1] }).set({ opacity: 0.5 });",
    "useTiles({ image, grid: { tiles: [1], mapWidthTiles: 1, mapHeightTiles: 1 } });",
  ].join("\n"),
  "src/bad.ts": [
    'import { useScenery } from "#gwen/backdrop";',
    'declare const image: Parameters<typeof useScenery>[0]["image"];',
    'useScenery({ image, repeat: "z" });',
  ].join("\n"),
};

/** The errors of `SOURCES` when both entries are typed. */
const EXPECTED = ["src/bad-colour.ts TS2322", "src/unknown.ts TS2305"];

function write(root: string, files: Readonly<Record<string, string>>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), `${text}\n`);
  }
}

function link(root: string, name: string, target: string): void {
  const at = path.join(root, "node_modules", name);
  mkdirSync(path.dirname(at), { recursive: true });
  symlinkSync(realpathSync(target), at, "dir");
}

/** Runs `body` in an empty game that lists `@gwenjs/app` and `vite`, then removes it. */
async function inGame(body: (root: string) => Promise<void>): Promise<void> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-contract-types-")));
  try {
    write(root, { "package.json": '{ "type": "module" }' });
    link(root, "@gwenjs/app", appRoot);
    link(root, "vite", path.join(appRoot, "node_modules", "vite"));
    await body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function moduleWith(name: string, extra: object): GwenModuleEntry {
  return defineGwenModule({ meta: { name }, setup() {}, ...extra });
}

function renderer(name: string): GwenModuleEntry {
  return moduleWith(name, { implements: { visual: `${name}/visual`, hud: `${name}/hud` } });
}

async function prepare(root: string, modules: GwenModuleEntry[] = []): Promise<void> {
  const app = new GwenApp();
  await app.setupModules(resolveLoadedConfig({ modules, localModulesDir: false }));
  await app.prepare(root);
}

/** `tsc -p .gwen/tsconfig.json` in the game: one `file TSxxxx` per error, and the raw output. */
function typecheck(root: string): { errors: string[]; output: string } {
  let output = "";
  try {
    const args = [tsc, "-p", ".gwen/tsconfig.json", "--pretty", "false"];
    execFileSync(process.execPath, args, { cwd: root, encoding: "utf8" });
  } catch (error) {
    if (typeof error !== "object" || error === null || !("stdout" in error)) throw error;
    output = String(error.stdout);
  }
  const errors = output
    .split("\n")
    .filter((line) => /error TS\d+/.test(line))
    .map((line) => line.replace(/(\(\d+,\d+\):)? ?error (TS\d+).*/, " $2").trim())
    .sort();
  return { errors, output };
}

const contractsFile = (root: string): string => path.join(root, ".gwen", "types", "contracts.d.ts");

/** The members of `GwenContractEntries`, read from the source of schema. */
function contractKeys(): string[] {
  const file = path.join(schemaRoot, "src", "contract-entries.ts");
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  return source.statements
    .filter(ts.isInterfaceDeclaration)
    .filter((node) => node.name.text === "GwenContractEntries")
    .flatMap((node) => node.members.map((member) => member.name?.getText(source) ?? ""))
    .sort();
}

describe("contract entry types", () => {
  it("a new project types the two entries before any build", async () => {
    await inGame(async (root) => {
      link(root, "@gwenjs/schema", schemaRoot);
      write(root, SOURCES);
      await prepare(root);

      const { errors, output } = typecheck(root);
      expect(errors, output).toEqual(EXPECTED);
    });
  }, 120_000);

  it("a new project types the backdrop before any build", async () => {
    await inGame(async (root) => {
      link(root, "@gwenjs/schema", schemaRoot);
      write(root, BACKDROP_SOURCES);
      await prepare(root);

      const { errors, output } = typecheck(root);
      expect(errors, output).toEqual(["src/bad.ts TS2322"]);
    });
  }, 120_000);

  it("the types hold under strict pnpm with skipLibCheck", async () => {
    await inGame(async (root) => {
      write(root, {
        ...SOURCES,
        // The control: this game cannot import schema itself.
        "src/control.ts": 'import type {} from "@gwenjs/schema";',
        "src/exported.ts": [
          'import type { GwenContractEntries } from "@gwenjs/app";',
          "export declare const entries: GwenContractEntries;",
        ].join("\n"),
      });
      await prepare(root);
      const config: unknown = JSON.parse(
        readFileSync(path.join(root, ".gwen", "tsconfig.json"), "utf8"),
      );
      expect(config).toMatchObject({ compilerOptions: { skipLibCheck: true } });

      const { errors, output } = typecheck(root);
      expect(errors, output).toEqual([EXPECTED[0], "src/control.ts TS2307", EXPECTED[1]]);
    });
  }, 120_000);

  it("an entry added by a package is typed", async () => {
    await inGame(async (root) => {
      write(root, {
        "node_modules/tiles-pkg/package.json":
          '{ "name": "tiles-pkg", "type": "module", "exports": { ".": { "types": "./index.d.ts" } } }',
        "node_modules/tiles-pkg/index.d.ts": [
          'declare module "@gwenjs/schema" {',
          "  interface GwenContractEntries { tiles: { useTiles: (size: number) => void } }",
          "}",
          "export declare const tiles: object;",
        ].join("\n"),
        // A game lists its modules in its config: this is what loads the merged declaration.
        "gwen.config.ts": 'export { tiles } from "tiles-pkg";',
        "src/good.ts": [
          'import { useTiles } from "#gwen/tiles";',
          "type IsAny<T> = 0 extends 1 & T ? true : false;",
          "export const tilesIsAny: IsAny<typeof useTiles> = false;",
          "useTiles(16);",
        ].join("\n"),
        "src/bad.ts": ['import { useTiles } from "#gwen/tiles";', 'useTiles("16");'].join("\n"),
      });
      link(path.join(root, "node_modules", "tiles-pkg"), "@gwenjs/schema", schemaRoot);
      await prepare(root, [moduleWith("tiles-pkg", { implements: { tiles: "tiles-pkg" } })]);

      const { errors, output } = typecheck(root);
      expect(errors, output).toEqual(["src/bad.ts TS2345"]);
    });
  }, 120_000);

  it("prepare writes the same contracts file for any renderer and keeps its mtime", async () => {
    await inGame(async (root) => {
      const file = contractsFile(root);
      await prepare(root, [renderer("@test/html")]);
      expect(existsSync(file), "prepare writes types/contracts.d.ts").toBe(true);
      const written = readFileSync(file, "utf8");
      const past = new Date("2020-01-01T00:00:00Z");
      utimesSync(file, past, past);

      await prepare(root, [renderer("@test/three")]);
      expect(statSync(file).mtimeMs).toBe(past.getTime());
      expect(readFileSync(file, "utf8")).toBe(written);
      await prepare(root);
      expect(statSync(file).mtimeMs).toBe(past.getTime());

      // Two other entries: the order of the modules does not change the file.
      const one = moduleWith("@test/one", { implements: { tiles: "@test/one/tiles" } });
      const two = moduleWith("@test/two", { implements: { audio: "@test/two/audio" } });
      await prepare(root, [one, two]);
      const both = readFileSync(file, "utf8");
      await prepare(root, [two, one]);
      expect(readFileSync(file, "utf8")).toBe(both);
      expect(both).toContain('declare module "#gwen/tiles"');
    });
  }, 120_000);

  it("prepare declares every key of GwenContractEntries", async () => {
    await inGame(async (root) => {
      await prepare(root);
      const file = contractsFile(root);
      const text = existsSync(file) ? readFileSync(file, "utf8") : "";
      const declared = [...text.matchAll(/declare module "#gwen\/([^"]+)"/g)]
        .map((match) => match[1])
        .sort();

      expect(contractKeys().length).toBeGreaterThan(0);
      expect(declared).toEqual(contractKeys());
    });
  }, 120_000);
});
