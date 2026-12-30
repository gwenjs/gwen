import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import {
  editManifest,
  fixtureOpener,
  SLOW_TEST_MS,
  writeDeep,
  writeSource,
} from "./helpers/fixture.js";
import { importSpecifiers } from "./helpers/import-scan.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string): string => readFileSync(path.join(root, file), "utf8");
const openFixture = fixtureOpener();

/** A module of `src`, or `{}` when it is absent: the test then fails on its assertion. */
const src = async <T>(name: string): Promise<Partial<T>> => {
  const file = `../src/${name}.js`;
  return import(/* @vite-ignore */ file).catch(() => ({}));
};

it("hud entry exported", async () => {
  const manifest: unknown = JSON.parse(read("package.json"));
  const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
  expect(manifest).toHaveProperty(["exports", "./hud-page"], {
    types: "./dist/hud-page.d.ts",
    import: "./dist/hud-page.js",
  });
  expect(read("vite.config.ts")).toContain("src/hud-page.ts");
  expect(snapshot).toHaveProperty(["./hud-page", "values"], ["hudPage"]);
  expect(read("README.md")).toContain("`@gwenjs/plugin-conformance/hud-page`");
  expect(read("README.md")).toContain("### `./hud-page`");
  const page = await src<typeof import("../src/hud-page.js")>("hud-page");
  expect(Object.keys(page)).toEqual(["hudPage"]);
});

it(
  "hud entry imported",
  async () => {
    const fixture = await openFixture();
    await editManifest(fixture.root, (manifest) => {
      manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
    });
    const lines = [
      'import { hudPage } from "@gwenjs/plugin-conformance/hud-page";',
      "export { hudPage };",
      "",
    ].join("\n");
    await writeSource(fixture.root, "src/a.ts", lines);
    await writeDeep(fixture.root, "tests/hud.test.ts", lines);
    const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const imports = report.findings
      .filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"))
      .map((finding) => `${finding.code} ${finding.file}:${finding.line}`);
    // The entry is for tests: `src` may not import it.
    expect(imports).toEqual(["CONFORMANCE:IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  },
  SLOW_TEST_MS,
);

/** `entry` and every file of `src` it reaches by a relative import. */
function reached(entry: string, seen = new Set<string>()): Set<string> {
  const file = `src/${entry}`;
  expect(existsSync(path.join(root, file)), `${file} exists`).toBe(true);
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const specifier of importSpecifiers(read(file))) {
    if (!specifier.startsWith(".")) continue;
    reached(path.join(path.dirname(entry), specifier.replace(/\.js$/, ".ts")), seen);
  }
  return seen;
}

const RENDERER_OR_ELEMENT =
  /renderer-(html|canvas|three)|\b(pixi|three)\b|querySelector|getElements?By|textContent|innerHTML|shadowRoot|\bdocument\b/i;

it("hud platforms", () => {
  const files = [...reached("hud-page.ts")];
  const nodeImports = files
    .flatMap((file) => importSpecifiers(read(file)))
    .filter((each) => each.startsWith("node:") || builtinModules.includes(each));
  expect(nodeImports).toEqual([]);
  for (const file of files) expect(read(file), file).not.toMatch(RENDERER_OR_ELEMENT);
});

/** The `en` and `fr` lines of code `name` in the table that generates the errors pages. */
const texts = (name: string): string[] =>
  read("errors.table.json").split(`"name": "${name}",`)[1]?.split("\n").slice(1, 3) ?? [];

it("hud error texts", () => {
  const imports = texts("IMPORT_FOREIGN_PLUGIN");
  expect(imports).toHaveLength(2);
  for (const text of imports) expect(text).toContain("`@gwenjs/plugin-conformance/hud-page`");
});
