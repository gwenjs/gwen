/**
 * The contract entries (`#gwen/<entry>`): `implements` of a module, and `contracts` of
 * `gwen.config.ts`, which chooses between two modules.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import type { GwenConfigIssue } from "@gwenjs/schema";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { linkContracts } from "../src/contracts.js";
import type { GwenModuleEntry } from "../src/types.js";

function moduleWith(name: string, extra: object): GwenModuleEntry {
  return defineGwenModule({ meta: { name }, setup() {}, ...extra });
}

function renderer(name: string): GwenModuleEntry {
  return moduleWith(name, { implements: { visual: `${name}/visual` } });
}

/** Runs `setupModules` and returns the app and the error, which is `undefined` when none. */
async function boot(
  modules: GwenModuleEntry[],
  extra: object = {},
): Promise<{ app: GwenApp; error: unknown }> {
  const app = new GwenApp();
  try {
    await app.setupModules(resolveLoadedConfig({ modules, localModulesDir: false, ...extra }));
    return { app, error: undefined };
  } catch (error) {
    return { app, error };
  }
}

function issuesOf(error: unknown, code = "APP:CONFIG_INVALID"): readonly GwenConfigIssue[] {
  expect(error).toBeInstanceOf(GwenAppConfigError);
  if (!(error instanceof GwenAppConfigError)) throw new Error("expected GwenAppConfigError");
  expect(error.code).toBe(code);
  return error.issues;
}

/** What the import of an entry that waits for a choice says, for a config that boots. */
async function clashOf(modules: GwenModuleEntry[], entry: string): Promise<string> {
  const { app, error } = await boot(modules);
  expect(error).toBeUndefined();
  const issue = app.contractClashes.get(entry)?.issue;
  return `"${issue?.path}" expected ${issue?.expected}, received ${issue?.received}`;
}

const paths = (error: unknown): string[] => issuesOf(error).map((issue) => issue.path);

describe("contract entries", () => {
  it("two providers clash", async () => {
    const both = () => [renderer("@test/html"), renderer("@test/three")];
    const message = await clashOf(both(), "visual");
    expect(message).toContain('"contracts.visual"');
    expect(message).toContain('"@test/html"');
    expect(message).toContain('"@test/three"');
    expect(message).toContain('contracts: { visual: "@test/html" }');

    const chosen = await boot(both(), { contracts: { visual: "@test/three" } });
    expect(chosen.error).toBeUndefined();
    expect([...chosen.app.contractLinks]).toEqual([["visual", "@test/three/visual"]]);
  });

  it("clash is data", async () => {
    const two = () => [renderer("@test/html"), renderer("@test/three")];
    const issue = {
      path: "contracts.visual",
      expected: 'one module, chosen in gwen.config.ts: contracts: { visual: "@test/html" }',
      received: '"@test/html" and "@test/three", which both implement "#gwen/visual"',
      owner: "@gwenjs/app",
    };
    const running = two().map((entry) => ("meta" in entry ? entry : entry.module));
    const linked = linkContracts(running, undefined, "/game/gwen.config.ts");
    expect(linked.issues).toEqual([]);
    expect([...linked.links]).toEqual([]);
    expect([...linked.clashes]).toEqual([
      ["visual", { configFile: "/game/gwen.config.ts", issue }],
    ]);

    const app = new GwenApp();
    const user = { modules: two(), localModulesDir: false as const };
    await app.setupModules(resolveLoadedConfig(user, "/game/gwen.config.ts"));
    expect([...app.contractClashes]).toEqual([...linked.clashes]);
    expect([...app.contractLinks]).toEqual([]);
    // Each read is a map of its own.
    expect(app.contractClashes).not.toBe(app.contractClashes);
  });

  it("types ignore choice", async () => {
    const draws = (name: string) =>
      moduleWith(name, { implements: { "my-entry": `${name}/x`, visual: `${name}/visual` } });
    const typesOf = async (extra: object): Promise<string> => {
      const root = mkdtempSync(path.join(tmpdir(), "gwen-contract-choice-"));
      try {
        const { app, error } = await boot([draws("@test/html"), draws("@test/three")], extra);
        expect(error).toBeUndefined();
        await app.prepare(root);
        return readFileSync(path.join(root, ".gwen", "types", "contracts.d.ts"), "utf8");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    };
    const waiting = await typesOf({});
    expect(waiting).toContain('declare module "#gwen/my-entry"');
    const chosen = { contracts: { "my-entry": "@test/html", visual: "@test/three" } };
    await expect(typesOf(chosen)).resolves.toBe(waiting);
  });

  it("bad choice refused", async () => {
    const one = () => [renderer("@test/html"), moduleWith("@test/other", {})];
    const refused = async (contracts: unknown, modules = one()): Promise<string[]> =>
      paths((await boot(modules, { contracts })).error);
    expect(await refused({ visual: "@test/other" })).toEqual(["contracts.visual"]);
    expect(await refused({ visual: "@test/nobody" })).toEqual(["contracts.visual"]);
    expect(await refused({ hud: "@test/html" })).toEqual(["contracts.hud"]);
    expect(await refused({ visual: 3 })).toEqual(["contracts.visual"]);
    expect(await refused("@test/html")).toEqual(["contracts"]);
    // Two implementers and a wrong choice: one issue, not a clash as well.
    const two = [renderer("@test/html"), renderer("@test/three")];
    expect(await refused({ visual: "@test/nobody" }, two)).toEqual(["contracts.visual"]);

    const reserved = await boot([
      moduleWith("@test/taken", { meta: { name: "@test/taken", configKey: "contracts" } }),
    ]);
    const issues = issuesOf(reserved.error, "APP:CONFIG_CONFLICT");
    expect(issues.map((issue) => issue.path)).toEqual(["contracts"]);
  });

  it("bad implements refused", async () => {
    const refused = async (value: unknown): Promise<readonly GwenConfigIssue[]> =>
      issuesOf((await boot([moduleWith("@test/bad", { implements: value })])).error);
    for (const value of ["@test/bad/visual", null, ["@test/bad/visual"]]) {
      const issues = await refused(value);
      expect(issues.map((issue) => [issue.path, issue.owner])).toEqual([
        ["@test/bad.implements", "@test/bad"],
      ]);
    }
    for (const value of ["", 3]) {
      const issues = await refused({ visual: value });
      expect(issues.map((issue) => [issue.path, issue.owner])).toEqual([
        ["@test/bad.implements.visual", "@test/bad"],
      ]);
    }
    expect((await boot([moduleWith("@test/none", { implements: {} })])).error).toBeUndefined();
  });

  it("quotes an entry name that is no identifier", async () => {
    const draws = (name: string) =>
      moduleWith(name, { implements: { "my-entry": `${name}/x`, visual: `${name}/visual` } });
    const both = [draws("@test/html"), draws("@test/three")];
    await expect(clashOf(both, "my-entry")).resolves.toContain(
      'contracts: { "my-entry": "@test/html" }',
    );
    await expect(clashOf(both, "visual")).resolves.toContain('contracts: { visual: "@test/html" }');
  });

  it("names three modules of one entry", async () => {
    const two = [renderer("@test/a"), renderer("@test/b")];
    await expect(clashOf(two, "visual")).resolves.toContain(
      '"@test/a" and "@test/b", which both implement "#gwen/visual"',
    );
    const three = [renderer("@test/a"), renderer("@test/b"), renderer("@test/c")];
    await expect(clashOf(three, "visual")).resolves.toContain(
      '"@test/a", "@test/b" and "@test/c", which all implement "#gwen/visual"',
    );
  });

  it("reports only a wrong implements that was chosen", async () => {
    const bad = (value: unknown) => [
      moduleWith("@test/bad", { implements: value }),
      renderer("@test/html"),
    ];
    const refused = async (value: unknown, contracts: object): Promise<string[]> =>
      paths((await boot(bad(value), { contracts })).error);
    const choice = { visual: "@test/bad" };
    expect(await refused({ visual: 3 }, choice)).toEqual(["@test/bad.implements.visual"]);
    expect(await refused("@test/bad/visual", choice)).toEqual(["@test/bad.implements"]);
    // The cause hides no wrong choice of another entry.
    expect(await refused({ visual: 3 }, { ...choice, hud: "@test/bad" })).toEqual([
      "@test/bad.implements.visual",
      "contracts.hud",
    ]);
    expect(await refused("@test/bad/visual", { ...choice, hud: "@test/html" })).toEqual([
      "@test/bad.implements",
      "contracts.hud",
    ]);
  });

  it("entry keys typed", () => {
    const require = createRequire(import.meta.url);
    const tsc = path.join(path.dirname(require.resolve("typescript/package.json")), "bin", "tsc");
    const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
    // A folder of its own for each run: the dev and the prod project run this file at once.
    const dir = mkdtempSync(path.join(fixtures, "run-entries-"));
    try {
      mkdirSync(dir, { recursive: true });
      const call = (body: string) =>
        [
          'import { defineConfig } from "@gwenjs/app";',
          'import { defineGwenModule } from "@gwenjs/kit/module";',
          "",
          `export const value = ${body};`,
          "",
        ].join("\n");
      const files = {
        "good.ts": call(
          '[defineGwenModule({ meta: { name: "a" }, implements: { visual: "a/visual", hud: "a/hud" }, setup() {} }), defineConfig({ contracts: { visual: "a", hud: "a" } })]',
        ),
        "choice.ts": call('defineConfig({ contracts: { unknown: "a" } })'),
        "module.ts": call(
          'defineGwenModule({ meta: { name: "a" }, implements: { unknown: "a/x" }, setup() {} })',
        ),
      };
      for (const [file, text] of Object.entries(files)) writeFileSync(path.join(dir, file), text);
      writeFileSync(
        path.join(dir, "tsconfig.json"),
        JSON.stringify({
          // The config of this package: the test names no file outside it.
          extends: fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
          compilerOptions: { noEmit: true, composite: false, incremental: false },
          include: Object.keys(files),
          // The package config excludes `tests/fixtures`, where this folder is.
          exclude: [],
        }),
      );
      let output = "";
      try {
        execFileSync(process.execPath, [tsc, "-p", dir, "--pretty", "false"], { encoding: "utf8" });
      } catch (error) {
        if (typeof error !== "object" || error === null || !("stdout" in error)) throw error;
        output = String(error.stdout);
      }
      const errors = output
        .split("\n")
        .flatMap((line) => /(\w+\.ts)\(\d+,\d+\): error (TS\d+)/.exec(line)?.slice(1, 3) ?? []);
      expect(errors, output).toEqual(["choice.ts", "TS2353", "module.ts", "TS2353"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
