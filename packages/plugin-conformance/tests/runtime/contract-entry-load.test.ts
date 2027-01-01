import path from "node:path";
import { describe, expect, it } from "vitest";
import { runPluginConformance } from "@gwenjs/plugin-conformance/runtime";
import type { RuntimeConformanceReport } from "@gwenjs/plugin-conformance/runtime";
import { withPrivateTmpdir } from "../helpers/fixture.js";
import { factorySource, spec, writePluginPackage } from "../helpers/runtime.js";

declare global {
  /** Set by a built fixture file: the functions it imported from the contract entries. */
  var __gwenContractStandIns: unknown;
}

const IMPORTS = [
  'import { useBox, useImage, preloadImage } from "#gwen/visual";',
  'import { useHudText } from "#gwen/hud";',
  "",
].join("\n");

const PUBLISH =
  "globalThis.__gwenContractStandIns = { useBox, useImage, preloadImage, useHudText };";

/**
 * Run the suite on a built plugin whose entry is `source`, and take what it published.
 * The package sits under `node_modules`, so Vitest leaves its built file to Node, as in a real
 * run where the suite itself is installed.
 */
async function load(source: string): Promise<{
  readonly report: RuntimeConformanceReport;
  readonly published: readonly (readonly [string, unknown])[];
}> {
  return withPrivateTmpdir(async (dir) => {
    const root = path.join(dir, "node_modules/@fixture/plugin");
    await writePluginPackage(root, {
      name: "@fixture/plugin",
      files: { "dist/index.js": source },
    });
    const report = await runPluginConformance(spec({ root }));
    const marker = globalThis.__gwenContractStandIns;
    delete globalThis.__gwenContractStandIns;
    const published = typeof marker === "object" && marker !== null ? Object.entries(marker) : [];
    return { report, published };
  });
}

/** The message `value` throws when it is called, or how it did not. */
function thrownBy(value: unknown): string {
  if (typeof value !== "function") return "not a function";
  try {
    value();
  } catch (error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
  return "did not throw";
}

describe("runPluginConformance contract entries", () => {
  it("loads a dist that imports every name", async () => {
    const { report, published } = await load(`${IMPORTS}${PUBLISH}\n${factorySource("Plugin")}`);

    expect(report.findings).toEqual([]);
    expect(published.map(([name, value]) => [name, typeof value])).toEqual([
      ["useBox", "function"],
      ["useImage", "function"],
      ["preloadImage", "function"],
      ["useHudText", "function"],
    ]);
  });

  it("reports a plugin that calls useBox in setup", async () => {
    const { report } = await load(
      `${IMPORTS}export function Plugin() {\n  return { name: "Plugin", setup() { useBox({ w: 1, h: 1, color: "#fff" }); } };\n}\n`,
    );

    expect(report.findings.map((finding) => finding.message).join("\n")).toContain(
      'useBox of "#gwen/visual" was called: this check has no renderer',
    );
  });

  it("every stand-in throws when called", async () => {
    const { published } = await load(`${IMPORTS}${PUBLISH}\n${factorySource("Plugin")}`);

    const rows = [
      ["useBox", "#gwen/visual"],
      ["useImage", "#gwen/visual"],
      ["preloadImage", "#gwen/visual"],
      ["useHudText", "#gwen/hud"],
    ];
    expect(published.map(([, value]) => thrownBy(value))).toEqual(
      rows.map(([name, id]) => `${name} of "${id}" was called: this check has no renderer`),
    );
  });

  it("every backdrop stand-in throws when called", async () => {
    const source = [
      'import { useTiles, useScenery } from "#gwen/backdrop";',
      "globalThis.__gwenContractStandIns = { useTiles, useScenery };",
      factorySource("Plugin"),
    ].join("\n");

    const { published } = await load(source);

    expect(published.map(([, value]) => thrownBy(value))).toEqual(
      ["useTiles", "useScenery"].map(
        (name) => `${name} of "#gwen/backdrop" was called: this check has no renderer`,
      ),
    );
  });
});
