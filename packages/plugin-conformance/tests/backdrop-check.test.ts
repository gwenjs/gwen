import { readFileSync } from "node:fs";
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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string): string => readFileSync(path.join(root, file), "utf8");
const openFixture = fixtureOpener();
const ENTRY = "@gwenjs/plugin-conformance/backdrop";

it(
  "backdrop check entry",
  async () => {
    expect(JSON.parse(read("package.json"))).toHaveProperty(["exports", "./backdrop"], {
      types: "./dist/backdrop.d.ts",
      import: "./dist/backdrop.js",
    });
    expect(read("vite.config.ts")).toContain("src/backdrop.ts");
    expect(JSON.parse(read("public-api.snap.json"))).toHaveProperty(
      ["./backdrop", "values"],
      ["DRAWING_VIEWPORT", "checkBackdrop"],
    );
    expect(read("README.md")).toContain("### `./backdrop`\n");

    // The entry is for tests: `src` may not import it.
    const fixture = await openFixture();
    await editManifest(fixture.root, (manifest) => {
      manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
    });
    const lines = `import { checkBackdrop } from "${ENTRY}";\nexport { checkBackdrop };\n`;
    await writeSource(fixture.root, "src/a.ts", lines);
    await writeDeep(fixture.root, "tests/backdrop.test.ts", lines);
    const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const imports = report.findings
      .filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"))
      .map((finding) => `${finding.code} ${finding.file}:${finding.line}`);
    expect(imports).toEqual(["CONFORMANCE:IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  },
  SLOW_TEST_MS,
);

it("backdrop check error text", () => {
  const texts =
    read("errors.table.json").split('"name": "DRAWING",')[1]?.split("\n").slice(1, 3) ?? [];
  expect(texts).toHaveLength(2);
  // "of" in English, "de" in French.
  for (const [at, text] of texts.entries()) {
    expect(text).toContain(`\`checkBackdrop\` ${at === 0 ? "of" : "de"} \`${ENTRY}\``);
  }
});

it("backdrop check unread page", async () => {
  const file = "../src/backdrop.js";
  // `{}` when the entry is absent: the test then fails on its assertion.
  const entry: Partial<typeof import("../src/backdrop.js")> = await import(
    /* @vite-ignore */ file
  ).catch(() => ({}));
  expect(entry.checkBackdrop, "checkBackdrop is exported").toBeDefined();
  if (!entry.checkBackdrop) return;
  expect(entry.DRAWING_VIEWPORT).toEqual({ width: 800, height: 1120 });

  // A PNG of 64 by 32 pixels: readable, and not the size of the viewport.
  const { SHEET } = await import("../src/backdrop/steps.js");
  const small = Buffer.from(SHEET.url?.split(",")[1] ?? "", "base64");
  const noPng = new Uint8Array([1, 2, 3]);
  const rows: readonly (readonly [
    state: string | undefined,
    density: number,
    shot: Uint8Array,
    says: string,
  ])[] = [
    [undefined, 1, noPng, "no state"],
    ["absent 800x1120 1", 1, noPng, "does not run backdropPage"],
    ["late 800x1120 1", 1, noPng, 'the step "map-0.75" is never ready'],
    ["unknown 800x1120 1", 1, noPng, 'does not know the step "map-0.75"'],
    ["shown 800x1120 2", 1, noPng, "density 2, not 1"],
    ["shown 400x300 1", 1, noPng, "the page is 400x300"],
    ["shown 800x1120 1", 0, noPng, "density 0 is not 1 or 2"],
    ["shown 800x1120 1", 3, noPng, "density 3 is not 1 or 2"],
    ["shown 800x1120 1", 1, noPng, "not a PNG"],
    ["shown 800x1120 1", 1, small, "the screenshot is 64x32"],
  ];
  for (const [state, density, shot, says] of rows) {
    const found = await entry.checkBackdrop(
      { evaluate: async () => state, screenshot: async () => shot },
      { density },
    );
    expect(found, says).toEqual([
      {
        code: "CONFORMANCE:DRAWING",
        message: expect.stringContaining(says),
        hint: expect.any(String),
      },
    ]);
  }
});
