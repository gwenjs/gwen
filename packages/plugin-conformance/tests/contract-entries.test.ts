import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { CORE_RANGE } from "@gwenjs/schema";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import { editManifest, fixtureOpener, SLOW_TEST_MS, writeDeep } from "./helpers/fixture.js";

const openFixture = fixtureOpener();
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const namesFile = path.join(packageRoot, "src/contract-entries.ts");

const CORE = "@gwenjs/core";

const EVERY_NAME = [
  'import { useBox, useImage, preloadImage } from "#gwen/visual";',
  'import { useHudText } from "#gwen/hud";',
  "export { useBox, useImage, preloadImage, useHudText };",
  "",
].join("\n");

/** Import and peer findings of a copy of the clean plugin holding `files`, with these peers. */
async function check(
  files: Readonly<Record<string, string>>,
  peers: Readonly<Record<string, string>> = {},
): Promise<string[]> {
  const fixture = await openFixture();
  await editManifest(fixture.root, (manifest) => {
    manifest.peerDependencies = { ...peers };
  });
  for (const [file, source] of Object.entries(files)) {
    await writeDeep(fixture.root, file, source);
  }
  const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
  return report.findings
    .filter((finding) => /^CONFORMANCE:(IMPORT_|PEER_)/.test(finding.code))
    .map(
      (finding) =>
        `${finding.code.replace("CONFORMANCE:", "")} ${finding.file ?? "-"}:${finding.line ?? 0} ${finding.message}`,
    );
}

/** Messages `tsc` gives for `src/contract-entries.ts` when its text is `text`. */
function diagnosticsOf(text: string): string[] {
  const config = path.join(packageRoot, "tsconfig.test.json");
  const read = ts.readConfigFile(config, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, packageRoot);
  const options: ts.CompilerOptions = { ...parsed.options, noEmit: true };
  const host = ts.createCompilerHost(options);
  const realGetSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, ...rest) =>
    path.resolve(fileName) === namesFile
      ? ts.createSourceFile(fileName, text, languageVersion, true)
      : realGetSourceFile(fileName, languageVersion, ...rest);
  const program = ts.createProgram([namesFile], options, host);
  return ts
    .getPreEmitDiagnostics(program, program.getSourceFile(namesFile))
    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
}

/** The `## Imports` section of a docs page. */
async function importsSection(page: string): Promise<string> {
  const text = await readFile(path.resolve(packageRoot, "../..", page), "utf8");
  const start = text.indexOf("\n## Imports {#imports}");
  const end = text.indexOf("\n## ", start + 1);
  return start === -1 ? "" : text.slice(start, end === -1 ? undefined : end);
}

describe("contract entries", { timeout: SLOW_TEST_MS }, () => {
  it("accepts contract entry names with no peer", async () => {
    const findings = await check({
      "src/a.ts": EVERY_NAME,
      "tests/a.test.ts": EVERY_NAME,
      "dist/a.js": EVERY_NAME,
    });

    expect(findings).toEqual([]);
  });

  it("refuses a name an entry lacks", async () => {
    const source = 'import { useCircle } from "#gwen/visual";\nexport { useCircle };\n';
    const findings = await check({
      "src/a.ts": source,
      "src/b.ts": 'import { useBox } from "#gwen/hud";\nexport { useBox };\n',
      "tests/a.test.ts": source,
    });

    expect(findings).toEqual([
      'IMPORT_NOT_PUBLIC src/a.ts:1 "useCircle" is not exported by "#gwen/visual"',
      'IMPORT_NOT_PUBLIC src/b.ts:1 "useBox" is not exported by "#gwen/hud"',
      'IMPORT_NOT_PUBLIC tests/a.test.ts:1 "useCircle" is not exported by "#gwen/visual"',
    ]);
  });

  it("refuses a default import of an entry", async () => {
    const findings = await check({
      "src/a.ts": 'import visual from "#gwen/visual";\nexport { visual };\n',
    });

    expect(findings).toEqual(['IMPORT_NOT_PUBLIC src/a.ts:1 "#gwen/visual" has no default export']);
  });

  it("refuses a misspelt entry beside a good one", async () => {
    const ids = ["#gwen/visaul", "#gwen/sytem", "#gwen/visual/x"];
    const source = ["#gwen/visual", ...ids].map((id) => `import ${JSON.stringify(id)};\n`).join("");

    const findings = await check({ "src/a.ts": source });

    expect(findings).toEqual(
      ids.map(
        (id, index) => `IMPORT_DEEP src/a.ts:${index + 2} "${id}" is not an entry of ${CORE}`,
      ),
    );
  });

  it("tsc refuses a changed list of names", async () => {
    const source = await readFile(namesFile, "utf8").catch(() => "");
    expect(source).toContain("export const CONTRACT_ENTRY_NAMES");
    expect(diagnosticsOf(source)).toEqual([]);

    const changes = {
      "a name removed": source.replace(/useImage: true,?/, ""),
      "a name added": source.replace("useImage: true", "useImage: true, useCircle: true"),
      "an entry removed": source.replace(/hud: \{[^}]*\},?/, ""),
    };
    for (const [change, text] of Object.entries(changes)) {
      expect(text, change).not.toBe(source);
      expect(diagnosticsOf(text), change).not.toEqual([]);
    }
  });

  it("both pages document the entries", async () => {
    const pages = [
      {
        page: "docs/kit/plugin-conformance.md",
        words: ["asks no package for them", "throws"],
        link: "(/kit/custom-module#contract-entries)",
      },
      {
        page: "docs/fr/kit/plugin-conformance.md",
        words: ["ne demande aucun paquet", "lance une erreur"],
        link: "(/fr/kit/custom-module#contract-entries)",
      },
    ];
    for (const { page, words, link } of pages) {
      const section = await importsSection(page);
      const needles = ["`#gwen/visual`", "`#gwen/hud`", "`@gwenjs/core`", "Vitest", link, ...words];
      expect(
        needles.filter((needle) => !section.includes(needle)),
        page,
      ).toEqual([]);
    }
  });

  it("an entry in src uses the core peer", async () => {
    const peers = { [CORE]: CORE_RANGE };
    for (const id of ["#gwen/visual", "#gwen/hud"]) {
      const source = `import ${JSON.stringify(id)};\n`;
      expect(await check({ "src/a.ts": source }, peers), id).toEqual([]);
    }

    const unused = `PEER_UNUSED package.json:20 peer "${CORE}" is declared but src never uses it`;
    expect(await check({ "src/a.ts": 'import "#gwen/visaul";\n' }, peers)).toContain(unused);
    expect(await check({ "tests/a.test.ts": 'import "#gwen/visual";\n' }, peers)).toEqual([unused]);
  });
});
