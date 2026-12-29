import { describe, expect, it } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { ConformanceFinding, ConformanceReport } from "@gwenjs/plugin-conformance";
import {
  editManifest,
  fixtureOpener,
  readPackageText,
  writeDeep,
  writeInstalledPackage,
  writeSource,
} from "./helpers/fixture.js";

const FOREIGN = "CONFORMANCE:ERROR_PREFIX_FOREIGN";
const INVALID = "CONFORMANCE:ERROR_PREFIX_INVALID";
const PACKAGE_NAME = "@fixture/good-plugin";

const open = fixtureOpener();

interface Setup {
  /** The `gwen.errorPrefix` value, written as is. `undefined` leaves the key out. */
  readonly prefix?: unknown;
  readonly name?: string;
  readonly bases?: readonly string[];
  /** Lines of `src/index.ts`. */
  readonly source?: readonly string[];
}

/** A copy of the clean fixture, edited as `setup` says. */
async function prepare(setup: Setup): Promise<string> {
  const fixture = await open();
  await editManifest(fixture.root, (manifest) => {
    if (setup.name !== undefined) manifest.name = setup.name;
    manifest.gwen = {
      type: "plugin",
      ...(setup.prefix === undefined ? {} : { errorPrefix: setup.prefix }),
      ...(setup.bases === undefined ? {} : { extends: [...setup.bases] }),
    };
  });
  if (setup.source !== undefined) {
    await writeSource(fixture.root, "src/index.ts", `${setup.source.join("\n")}\n`);
  }
  return fixture.root;
}

async function run(root: string, profile: "plugin" | "package" = "plugin") {
  return checkPluginPackage({ root, profile });
}

function prefixFindings(report: ConformanceReport): ConformanceFinding[] {
  return report.findings.filter((finding) => finding.code.startsWith("CONFORMANCE:ERROR_PREFIX_"));
}

function codesOf(report: ConformanceReport): string[] {
  const codes: string[] = prefixFindings(report).map((finding) => finding.code);
  return codes;
}

describe("error-prefix check", () => {
  it("reports a code literal with a foreign prefix", async () => {
    const source = [
      "export function mount(): never {",
      '  throw new TintError("RENDERER_THREE:NOT_MOUNTED");',
      "}",
    ];
    const report = await run(await prepare({ prefix: "TINT", source }));
    expect(report.checks).toContain("error-prefix");
    const found = prefixFindings(report);
    expect(found).toHaveLength(1);
    expect(found[0]?.code).toBe(FOREIGN);
    expect(found[0]?.file).toBe("src/index.ts");
    expect(found[0]?.line).toBe(2);
    expect(found[0]?.message).toContain("RENDERER_THREE");
    expect(found[0]?.message).toContain("TINT");
    expect(found[0]?.hint.length).toBeGreaterThan(0);
  });

  it("reports a framework prefix literal", async () => {
    const source = [
      "export const first = new GwenError(`KIT:BAD_SPEC`);",
      "",
      'export const second = new GwenError("CORE:OUTSIDE_ACTOR_CONTEXT", { hint: "x" });',
    ];
    const report = await run(await prepare({ prefix: "TINT", source }));
    expect(report.checks).toContain("error-prefix");
    const found = prefixFindings(report);
    expect(found.map((finding) => finding.code)).toEqual([FOREIGN, FOREIGN]);
    expect(found.map((finding) => finding.line)).toEqual([1, 3]);
    expect(found[0]?.message).toContain("KIT");
    expect(found[0]?.message).toContain("TINT");
    expect(found[1]?.message).toContain("CORE");
    expect(found[1]?.message).toContain("TINT");
  });

  it("reports a foreign featureDisabled namespace", async () => {
    const source = [
      'export const own = featureDisabled("TINT", "tint", "paint");',
      'export const foreign = featureDisabled("CORE", "tint", "paint");',
      'export const member = kit.featureDisabled("AUDIO", "tint", "paint");',
      'export const computed = featureDisabled(namespace, "tint", "paint");',
    ];
    const root = await prepare({ prefix: "TINT", source });
    // A test file is not read.
    await writeDeep(
      root,
      "src/feature.test.ts",
      'export const t = featureDisabled("KIT", "a", "b");',
    );
    const report = await run(root);
    expect(report.checks).toContain("error-prefix");
    const found = prefixFindings(report);
    expect(found.map((finding) => finding.code)).toEqual([FOREIGN, FOREIGN]);
    expect(found.map((finding) => finding.file)).toEqual(["src/index.ts", "src/index.ts"]);
    expect(found.map((finding) => finding.line)).toEqual([2, 3]);
    expect(found[0]?.message).toContain("CORE");
    expect(found[0]?.message).toContain("TINT");
    expect(found[1]?.message).toContain("AUDIO");
    expect(found[0]?.hint).toContain("TINT");
  });

  it("reports an extension that throws its base's prefix", async () => {
    const source = ['export const fail = () => new BaseError("BASE:FAILED");'];
    const root = await prepare({ prefix: "EXT", bases: ["@fixture/base"], source });
    await writeInstalledPackage(root, "@fixture/base", {
      gwen: { type: "plugin", errorPrefix: "BASE" },
    });
    const report = await run(root);
    expect(report.checks).toContain("error-prefix");
    const found = prefixFindings(report);
    expect(found).toHaveLength(1);
    expect(found[0]?.code).toBe(FOREIGN);
    expect(found[0]?.file).toBe("src/index.ts");
    expect(found[0]?.line).toBe(1);
    expect(found[0]?.message).toContain("BASE");
    expect(found[0]?.message).toContain("EXT");
  });

  it("ignores a foreign literal in a test file", async () => {
    const root = await prepare({ prefix: "TINT", source: ['export const ok = "TINT:OK";'] });
    const mock = 'export const mock = new CoreError("CORE:OUTSIDE_ACTOR_CONTEXT");';
    await writeSource(root, "src/mock.test.ts", mock);
    await writeDeep(root, "src/__tests__/mock.ts", mock);
    await writeDeep(root, "tests/mock.test.ts", mock);
    await writeDeep(root, "tests/helpers/mock.ts", mock);
    const report = await run(root);
    expect(report.checks).toContain("error-prefix");
    expect(codesOf(report)).toEqual([]);
  });

  it("ignores a literal that is not shaped PREFIX:CODE or has an interpolation", async () => {
    const source = [
      'export const a = new TintError("not a code");',
      'export const b = new TintError("core:x");',
      'export const c = new TintError("CORE:");',
      'export const d = new TintError("CORE:A:B");',
      "export const e = new TintError(`CORE:${code}`);",
      'export const f = new Error("CORE:X");',
      "export const g = new TintError(reason);",
      "export const h = new TintError();",
      'export const i = foreignFactory("CORE:X");',
      'export const j = new TintError("TINT:OK", "CORE:X");',
    ];
    const report = await run(await prepare({ prefix: "TINT", source }));
    expect(report.checks).toContain("error-prefix");
    expect(codesOf(report)).toEqual([]);
  });

  it("reports an errorPrefix equal to its base's", async () => {
    const root = await prepare({ prefix: "TINT", bases: ["@fixture/base"] });
    await writeInstalledPackage(root, "@fixture/base", {
      gwen: { type: "plugin", errorPrefix: "TINT" },
    });
    const report = await run(root);
    const found = prefixFindings(report);
    expect(found).toHaveLength(1);
    expect(found[0]?.code).toBe(FOREIGN);
    expect(found[0]?.file).toBe("package.json");
    const keyLine = (await readPackageText(root))
      .split("\n")
      .findIndex((line) => line.includes('"errorPrefix"'));
    expect(found[0]?.line).toBe(keyLine + 1);
    expect(found[0]?.message).toContain(PACKAGE_NAME);
    expect(found[0]?.message).toContain("@fixture/base");
  });

  it("reports an errorPrefix owned by another package", async () => {
    const report = await run(await prepare({ prefix: "CORE" }));
    const found = prefixFindings(report);
    expect(found).toHaveLength(1);
    expect(found[0]?.code).toBe(FOREIGN);
    expect(found[0]?.file).toBe("package.json");
    expect(found[0]?.message).toContain(PACKAGE_NAME);
    expect(found[0]?.message).toContain("@gwenjs/core");
  });

  it("refuses the SPRITE prefix to another package", async () => {
    const report = await run(await prepare({ prefix: "SPRITE", name: "@acme/sheets" }));
    const found = prefixFindings(report);
    expect(found.map((finding) => finding.code)).toEqual([FOREIGN]);
    expect(found[0]?.message).toContain("@gwenjs/sprite");
    const owner = await run(await prepare({ prefix: "SPRITE", name: "@gwenjs/sprite" }));
    expect(owner.checks).toContain("error-prefix");
    expect(codesOf(owner)).toEqual([]);
  });

  it("refuses the PLATFORMER prefix to another package", async () => {
    const report = await run(await prepare({ prefix: "PLATFORMER", name: "@acme/sheets" }));
    const found = prefixFindings(report);
    expect(found.map((finding) => finding.code)).toEqual([FOREIGN]);
    expect(found[0]?.message).toContain("@gwenjs/platformer-2d");
    const owner = await run(await prepare({ prefix: "PLATFORMER", name: "@gwenjs/platformer-2d" }));
    expect(owner.checks).toContain("error-prefix");
    expect(codesOf(owner)).toEqual([]);
  });

  it("accepts the package's own prefix", async () => {
    const source = [
      'export const ok = new TintError("TINT:NOT_MOUNTED");',
      "export const t = `TINT:X`;",
    ];
    const own = await run(await prepare({ prefix: "TINT", source }));
    expect(own.checks).toContain("error-prefix");
    expect(codesOf(own)).toEqual([]);
    const owner = await run(await prepare({ prefix: "AUDIO", name: "@gwenjs/audio" }));
    expect(owner.checks).toContain("error-prefix");
    expect(codesOf(owner)).toEqual([]);
  });

  it("accepts a rethrow of a caught GwenError", async () => {
    const source = [
      "export function wrap(run: () => void): void {",
      "  try {",
      "    run();",
      "  } catch (err) {",
      "    if (err instanceof GwenError) throw err;",
      '    throw new TintError("TINT:WRAPPED", { cause: err });',
      "  }",
      "}",
    ];
    const report = await run(await prepare({ prefix: "TINT", source }));
    expect(report.checks).toContain("error-prefix");
    expect(codesOf(report)).toEqual([]);
  });

  it("accepts a comparison of a caught code", async () => {
    const source = [
      "export function is(err: GwenError): boolean {",
      '  if (err.code === "CORE:OUTSIDE_ACTOR_CONTEXT") return true;',
      '  switch (err.code) { case "RENDERER_THREE:NOT_MOUNTED": return true; }',
      '  return err.code !== "KIT:BAD_SPEC";',
      "}",
    ];
    const report = await run(await prepare({ prefix: "TINT", source }));
    expect(report.checks).toContain("error-prefix");
    expect(codesOf(report)).toEqual([]);
  });

  it("runs error-prefix only when gwen.errorPrefix is set", async () => {
    const source = ['export const x = new TintError("CORE:X");'];
    const absent = await run(await prepare({ source }));
    expect(absent.checks).not.toContain("error-prefix");
    expect(codesOf(absent)).toEqual([]);
    const set = await run(await prepare({ prefix: "TINT", source }));
    expect(set.checks).toContain("error-prefix");
    expect(codesOf(set)).toEqual([FOREIGN]);
  });

  it("runs error-prefix for profile plugin and not for package", async () => {
    const source = ['export const x = new TintError("CORE:X");'];
    const root = await prepare({ prefix: "TINT", source });
    const plugin = await run(root, "plugin");
    expect(plugin.checks).toContain("error-prefix");
    expect(codesOf(plugin)).toEqual([FOREIGN]);
    const pkg = await run(root, "package");
    expect(pkg.checks).not.toContain("error-prefix");
    expect(codesOf(pkg)).toEqual([]);
  });

  it("reports an empty errorPrefix", async () => {
    const source = ['export const x = new TintError("CORE:X");'];
    const root = await prepare({ prefix: "", source });
    const report = await run(root);
    expect(report.checks).toContain("error-prefix");
    const found = prefixFindings(report);
    expect(found).toHaveLength(1);
    expect(found[0]?.code).toBe(INVALID);
    expect(found[0]?.file).toBe("package.json");
    expect(found[0]?.message).toContain('""');
  });

  it("reports a lowercase or non-string errorPrefix", async () => {
    const shown: Array<readonly [unknown, string]> = [
      ["tint", '"tint"'],
      ["Tint", '"Tint"'],
      [42, "42"],
      [null, "null"],
      [["TINT"], '["TINT"]'],
    ];
    for (const [value, text] of shown) {
      const report = await run(await prepare({ prefix: value }));
      const found = prefixFindings(report);
      expect(found, text).toHaveLength(1);
      expect(found[0]?.code, text).toBe(INVALID);
      expect(found[0]?.file, text).toBe("package.json");
      expect(found[0]?.message, text).toContain(text);
    }
  });
});
