import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { resolveGwenConfig } from "../src/config.js";
import type { ResolvedGwenConfig } from "../src/types.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function resolved(source: string): Promise<ResolvedGwenConfig> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-config-data-"));
  dirs.push(dir);
  writeFileSync(join(dir, "gwen.config.ts"), source);
  return resolveGwenConfig(dir);
}

/** Writes `gwen.config.ts` with the source and returns what resolving it throws, `undefined` when it resolves. */
async function failureOf(
  source: string,
): Promise<{ code?: string | undefined; message: string } | undefined> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-config-data-"));
  dirs.push(dir);
  writeFileSync(join(dir, "gwen.config.ts"), source);
  try {
    await resolveGwenConfig(dir);
    return undefined;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const code: unknown = "code" in error ? error.code : undefined;
    return { code: typeof code === "string" ? code : undefined, message: error.message };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const FIX = "declare the package and its export";

describe("config holds data only", () => {
  it("a runtime plugin value fails APP:CONFIG_INVALID with the fix", async () => {
    const instance = await failureOf(
      'export default { plugins: [{ name: "mine", setup() {} }] };\n',
    );
    expect(instance?.code).toBe("APP:CONFIG_INVALID");
    expect(instance?.message).toContain('"plugins.0"');
    expect(instance?.message).toContain(FIX);

    const factory = await failureOf("export default { plugins: [() => ({ name: 'mine' })] };\n");
    expect(factory?.code).toBe("APP:CONFIG_INVALID");
    expect(factory?.message).toContain('"plugins.0"');
    expect(factory?.message).toContain(FIX);

    const box = await failureOf("class Box {}\nexport default { viewports: { p1: new Box() } };\n");
    expect(box?.code).toBe("APP:CONFIG_INVALID");
    expect(box?.message).toContain('"viewports.p1"');
    expect(box?.message).toContain(FIX);

    const buildTime = await failureOf(
      'export default { vite: { plugins: [() => 1] }, hooks: { "build:before"() {} } };\n',
    );
    expect(buildTime).toBeUndefined();
    const declared = await failureOf(
      'export default { plugins: [{ src: "@scope/pkg", export: "Pkg", options: { a: 1 } }] };\n',
    );
    expect(declared).toBeUndefined();
    expect(await failureOf("export default { plugins: [] };\n")).toBeUndefined();
  });

  it("a malformed declaration fails APP:PLUGIN_NOT_DECLARATIVE", async () => {
    const unknownField = await failureOf("export default { plugins: [{ foo: 1 }] };\n");
    expect(unknownField?.code).toBe("APP:PLUGIN_NOT_DECLARATIVE");
    const noSrc = await failureOf('export default { plugins: [{ export: "Pkg" }] };\n');
    expect(noSrc?.code).toBe("APP:PLUGIN_NOT_DECLARATIVE");
    const both = await failureOf(
      'export default { plugins: [{ src: "@scope/pkg", options: {}, optionsFrom: "key" }] };\n',
    );
    expect(both?.code).toBe("APP:PLUGIN_NOT_DECLARATIVE");
    const provider = await failureOf("export default { logger: { providers: [{ foo: 1 }] } };\n");
    expect(provider?.code).toBe("APP:PLUGIN_NOT_DECLARATIVE");
  });

  it("screen.sizeProvider and logger.providers values fail", async () => {
    const size = await failureOf(
      "export default { screen: { sizeProvider: { getSize() { return { width: 1, height: 1 }; } } } };\n",
    );
    expect(size?.code).toBe("APP:CONFIG_INVALID");
    expect(size?.message).toContain('"screen.sizeProvider"');
    expect(size?.message).toContain("screenSizeProvider");

    const provider = await failureOf("export default { logger: { providers: [{ log() {} }] } };\n");
    expect(provider?.code).toBe("APP:CONFIG_INVALID");
    expect(provider?.message).toContain('"logger.providers.0"');
    expect(provider?.message).toContain("declaration");

    const declared = await failureOf(
      'export default { logger: { minLevel: "info", providers: [{ src: "@gwenjs/core", export: "consoleLogProvider" }] } };\n',
    );
    expect(declared).toBeUndefined();
  });

  it("only an unresolved #gwen/ failure names the fix", async () => {
    const unresolved = await failureOf(
      'import { defineSystem } from "#gwen/system";\nexport default { plugins: [] };\nconsole.log(defineSystem);\n',
    );
    expect(unresolved?.code).toBe("APP:CONFIG_LOAD_FAILED");
    expect(unresolved?.message).toContain("declare plugins by package and export");

    const syntax = await failureOf("export default { plugins: [;\n");
    expect(syntax?.code).toBe("APP:CONFIG_LOAD_FAILED");
    expect(syntax?.message).not.toContain("declare plugins by package and export");

    const otherImport = await failureOf('import "gwen-no-such-package";\nexport default {};\n');
    expect(otherImport?.code).toBe("APP:CONFIG_LOAD_FAILED");
    expect(otherImport?.message).not.toContain("declare plugins by package and export");
  });

  it("logger.minLevel is debug with engine.debug", async () => {
    expect((await resolved("export default { engine: { debug: true } };\n")).logger.minLevel).toBe(
      "debug",
    );
    expect((await resolved("export default {};\n")).logger.minLevel).toBe("warn");
    expect(
      (
        await resolved(
          'export default { engine: { debug: true }, logger: { minLevel: "error" } };\n',
        )
      ).logger.minLevel,
    ).toBe("error");
  });

  it("the error table and the TSDoc say the config raises both codes, unwrapped", () => {
    const here = fileURLToPath(new URL("..", import.meta.url));
    const table: unknown = JSON.parse(readFileSync(join(here, "errors.table.json"), "utf8"));
    const codes: unknown = isRecord(table) ? table.codes : undefined;
    const causeOf = (name: string, lang: "en" | "fr"): string => {
      const entry: unknown = Array.isArray(codes)
        ? codes.find((item: unknown) => isRecord(item) && item.name === name)
        : undefined;
      const text: unknown = !isRecord(entry) ? undefined : lang === "en" ? entry.en : entry.fr;
      const cause: unknown = isRecord(text) ? text.cause : undefined;
      return typeof cause === "string" ? cause : "";
    };
    for (const lang of ["en", "fr"] as const) {
      expect(causeOf("PLUGIN_NOT_DECLARATIVE", lang)).toContain("logger.providers");
      expect(causeOf("PLUGIN_NOT_DECLARATIVE", lang)).toContain("resolveGwenConfig");
      expect(causeOf("CONFIG_INVALID", lang)).toContain("plugins.0");
    }
    const source = readFileSync(join(here, "src/config.ts"), "utf8");
    const doc = source.slice(0, source.indexOf("export function resolveLoadedConfig"));
    expect(doc.slice(doc.lastIndexOf("/**"))).toContain("@throws {GwenAppConfigError}");
    expect(doc.slice(doc.lastIndexOf("/**"))).toContain("APP:PLUGIN_NOT_DECLARATIVE");
  });
});
