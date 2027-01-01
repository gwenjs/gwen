import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { STEPS } from "../src/backdrop/steps.js";
import { CONFORMANCE_CHECK_IDS } from "../src/check-ids.js";
import { ConformanceErrorCodes } from "../src/errors.generated.js";
import {
  FRAMEWORK_ENTRIES,
  FRAMEWORK_FORBIDDEN_IMPORTS,
  FRAMEWORK_TEST_ONLY_ENTRIES,
} from "../src/framework-entries.generated.js";
import { checkFences, extractFences, type Fence } from "@gwenjs/docs-check";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EN = "docs/kit/plugin-conformance.md";
const FR = "docs/fr/kit/plugin-conformance.md";
const PAGES: readonly string[] = [EN, FR];
const WORKFLOW = ".github/workflows/plugin-conformance.yml";
const SUITE = "packages/plugin-conformance/src/run-plugin-conformance-suite.ts";
const RUNTIME_TYPES = "packages/plugin-conformance/src/runtime/types.ts";
const CHECK_PACKAGE = "packages/plugin-conformance/src/check-plugin-package.ts";
const SELFTEST = ".github/selftest/plugin";
const GUIDE = "docs/kit/plugin-conformance.md";
const REQUIRED_IDS: readonly string[] = [
  "overview",
  "files",
  "workflow",
  "cli",
  "static-checks",
  "runtime-checks",
  "imports",
  "extensions",
  "errors",
  "troubleshooting",
];
const AS_CAST = /\bas\s+(?!const\b)[A-Za-z_]/;
const NON_NULL = /[A-Za-z0-9_)\]]!(?=[.[(;,)\]}]|\s*$)/;
const LOOSE_TYPE = new RegExp(`:\\s*${["a", "ny"].join("")}\\b`);
const UNDERSCORE_FIELD = /(?<![\w$])(?!this\._)[A-Za-z$][\w$]*\._[A-Za-z]\w*/;
const USES_LINE =
  /uses: gwenjs\/gwen\/(\.github\/workflows\/[\w.-]+\.ya?ml)@(v1-alpha|[0-9a-f]{40}|<[^>\n]+>)/g;

/** The file text, or "" when the file is absent, so every red is an assertion. */
function text(rel: string): string {
  const full = path.join(root, rel);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when `needle` stands alone in `haystack`: `core` is not found inside `physics-core`. */
function mentions(haystack: string, needle: string): boolean {
  return new RegExp(`(?<![\\w@/-])${escapeRegExp(needle)}(?![\\w-])`).test(haystack);
}

function ids(rel: string): string[] {
  return [...text(rel).matchAll(/\{#([a-z0-9-]+)\}/g)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

/** Lines of one `## ` section, from the heading that holds `{#id}` to the next `## `. */
function section(rel: string, id: string): string[] {
  const lines = text(rel).split("\n");
  const start = lines.findIndex((line) => line.startsWith("## ") && line.includes(`{#${id}}`));
  if (start < 0) return [];
  const body: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.startsWith("## ")) break;
    body.push(line);
  }
  return body;
}

/** True when a table row of `lines` holds the cell `` `value` `` on its own. */
function hasCell(lines: readonly string[], value: string): boolean {
  return lines.some(
    (line) =>
      line.startsWith("|") &&
      line
        .split("|")
        .map((cell) => cell.trim())
        .includes(`\`${value}\``),
  );
}

/** True when a table row of `lines` starts with the cell `` `value` ``, a suffix such as `(secret)` allowed. */
function startsRow(lines: readonly string[], value: string): boolean {
  return lines.some((line) => line.startsWith(`| \`${value}\``));
}

function checkFencesOf(rel: string): Fence[] {
  return extractFences(text(rel), rel).filter((fence) => fence.tag === "check");
}

/** Heading lines outside fences. */
function headingCount(rel: string): number {
  let open = false;
  let count = 0;
  for (const line of text(rel).split("\n")) {
    if (line.startsWith("```")) open = !open;
    if (!open && /^#{1,4} /.test(line)) count += 1;
  }
  return count;
}

function tableRowCount(rel: string): number {
  return text(rel)
    .split("\n")
    .filter((line) => line.startsWith("|")).length;
}

/** The keys at six spaces of indent in the block that starts at `header` (a four-space key). */
function workflowKeys(header: string): string[] {
  const keys: string[] = [];
  let inside = false;
  for (const line of text(WORKFLOW).split("\n")) {
    if (line === header) {
      inside = true;
      continue;
    }
    if (inside && /^ {0,4}\S/.test(line)) break;
    const key = /^ {6}([a-z][a-z-]*):\s*$/.exec(line)?.[1];
    if (inside && key !== undefined) keys.push(key);
  }
  return keys;
}

/** The members of the `RuntimeCheckId` union. */
function runtimeIds(): string[] {
  const source = text(RUNTIME_TYPES);
  const start = source.indexOf("export type RuntimeCheckId");
  const end = source.indexOf(";", start);
  if (start < 0 || end < 0) return [];
  return [...source.slice(start, end).matchAll(/\| "([a-z-]+)"/g)].map((match) => match[1] ?? "");
}

/** The row ids `describePluginConformance` registers: the titles of the row table and two literals. */
function rowIds(): string[] {
  const source = text(SUITE);
  const titles = [...source.matchAll(/title: "(R[A-Z0-9-]+)[ "]/g)].map((match) => match[1] ?? "");
  const literals = ["R10", "R12"].filter((id) => source.includes(`api.it("${id} `));
  return [...titles, ...literals];
}

/** The keys of the object `checkPluginRules` returns: the checks only profile `plugin` runs. */
function pluginOnlyChecks(): string[] {
  const body = /async function checkPluginRules[\s\S]*?return \{([^}]*)\};/.exec(
    text(CHECK_PACKAGE),
  )?.[1];
  if (body === undefined) return [];
  return body
    .split(",")
    .map((part) => (part.split(":")[0] ?? "").trim().replace(/^"|"$/g, ""))
    .filter((key) => key.length > 0);
}

/** Rule `n` of the section "Where official plugins live" of `CONTRIBUTING.md`, whitespace collapsed. */
function rule(n: number): string {
  const lines = text("CONTRIBUTING.md").split("\n");
  const heading = lines.indexOf("## Where official plugins live");
  if (heading === -1) return "";
  const rest = lines.slice(heading + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  const body = end === -1 ? rest : rest.slice(0, end);
  const start = body.findIndex((line) => line.startsWith(`${n}. `));
  if (start === -1) return "";
  const after = body.slice(start + 1);
  const next = after.findIndex((line) => /^\d+\. /.test(line));
  const own = [body[start] ?? "", ...(next === -1 ? after : after.slice(0, next))];
  return own.join("\n").replace(/\s+/g, " ").trim();
}

describe("plugin conformance docs", () => {
  it("the EN and FR pages exist and are in both sidebars", () => {
    for (const rel of PAGES) {
      expect(existsSync(path.join(root, rel)), rel).toBe(true);
    }
    const config = text("docs/.vitepress/config.ts");
    const kitEn = config.slice(
      config.indexOf("text: 'Kit — Extending GWEN'"),
      config.indexOf("text: 'API Reference'"),
    );
    const kitFr = config.slice(
      config.indexOf("text: 'Kit — Étendre GWEN'"),
      config.indexOf("text: 'Référence API'"),
    );
    expect(kitEn).toMatch(/link:\s*['"]\/kit\/plugin-conformance['"]/);
    expect(kitFr).toMatch(/link:\s*['"]\/fr\/kit\/plugin-conformance['"]/);
  });

  it("each page shows a caller job whose workflow file exists and documents every workflow input and the secret", () => {
    const inputs = workflowKeys("    inputs:");
    const secrets = workflowKeys("    secrets:");
    expect(inputs.length).toBeGreaterThan(0);
    expect(secrets.length).toBeGreaterThan(0);
    for (const rel of PAGES) {
      const page = text(rel);
      const calls = [...page.matchAll(USES_LINE)];
      const refs = calls.map((call) => call[2] ?? "");
      expect(refs, rel).toContain("v1-alpha");
      expect(
        refs.some((ref) => ref.startsWith("<")),
        `${rel} placeholder ref`,
      ).toBe(true);
      for (const call of calls) {
        expect(call[1], rel).toBe(WORKFLOW);
        expect(existsSync(path.join(root, call[1] ?? "")), `${rel} ${call[1]}`).toBe(true);
      }
      const documented = section(rel, "workflow");
      for (const name of [...inputs, ...secrets]) {
        expect(startsRow(documented, name), `${rel} documents ${name} in a table row`).toBe(true);
      }
    }
  });

  it("each page names the profile kit and the publish input of the workflow", () => {
    for (const rel of PAGES) {
      const lines = section(rel, "workflow");
      const starting = (start: string): string =>
        lines.find((line) => line.startsWith(start)) ?? "";
      const missing = (line: string, needles: readonly string[]): string[] =>
        needles.filter((needle) => !line.includes(needle));
      const profiles = ["`plugin`", "`package`", "`kit`"];
      expect(missing(starting("| `profile` |"), profiles), `${rel} profile row`).toEqual([]);
      const publishRow = starting("| `publish` |");
      expect(missing(publishRow, ["| string |", '| `""` |']), `${rel} publish row`).toEqual([]);
      const refusal = lines.find((line) => !/^[|-]/.test(line) && line.includes("`package`")) ?? "";
      expect(missing(refusal, [...profiles, "`publish`"]), `${rel} first step`).toEqual([]);
      const withStack = ["`plugin`", "`kit`", "`publish`", "`@gwenjs`", "`pnpm-lock.yaml`"];
      const stackPath = lines.find((line) => /^- .*`stack: true`/.test(line)) ?? "";
      expect(missing(stackPath, withStack), `${rel} stack path`).toEqual([]);
      const frozenPath = lines.find((line) => /^- .*`stack: false`/.test(line)) ?? "";
      expect(missing(frozenPath, ["`plugin`", "`kit`", "`publish`"]), `${rel} no stack`).toEqual(
        [],
      );
    }
  });

  it("each page lists the files a plugin repository adds", () => {
    expect(existsSync(path.join(root, SELFTEST)), SELFTEST).toBe(true);
    const needles = [
      "public-api.snap.json",
      "tests/plugin.conformance.test.ts",
      "@gwenjs/plugin-conformance/vitest",
      "describePluginConformance",
      "--write",
      "--lockfile-base",
      "pnpm-lock.yaml",
      "hookNamespace",
      "ci-status",
    ];
    for (const rel of PAGES) {
      const page = text(rel);
      for (const needle of needles) {
        expect(mentions(page, needle), `${rel} mentions ${needle}`).toBe(true);
      }
      expect(page, rel).toContain('"type": "plugin"');
      expect(page, rel).toContain(SELFTEST);
    }
  });

  it("each page names every static check and every runtime check", () => {
    const runtime = runtimeIds();
    expect(CONFORMANCE_CHECK_IDS.length).toBeGreaterThan(0);
    expect(runtime.length).toBeGreaterThan(0);
    for (const rel of PAGES) {
      const staticRows = section(rel, "static-checks");
      for (const id of CONFORMANCE_CHECK_IDS) {
        expect(hasCell(staticRows, id), `${rel} static check ${id}`).toBe(true);
      }
      const runtimeRows = section(rel, "runtime-checks");
      const rowChecks = runtimeRows
        .filter((line) => line.startsWith("| `R"))
        .map((line) => (line.split("|")[2] ?? "").trim());
      for (const id of runtime) {
        expect(rowChecks, `${rel} runtime check ${id}`).toContain(`\`${id}\``);
      }
    }
  });

  it("each page lists every row describePluginConformance registers", () => {
    const rows = rowIds();
    expect(rows.length).toBeGreaterThan(0);
    for (const rel of PAGES) {
      const lines = section(rel, "runtime-checks");
      for (const id of rows) {
        expect(hasCell(lines, id), `${rel} row ${id}`).toBe(true);
      }
    }
  });

  it("each page lists every framework entry, the test-only entries and the forbidden packages a plugin import is judged by", () => {
    const entries = Object.keys(FRAMEWORK_ENTRIES);
    const forbidden = FRAMEWORK_FORBIDDEN_IMPORTS;
    expect(entries.length).toBeGreaterThan(0);
    expect(FRAMEWORK_TEST_ONLY_ENTRIES.length).toBeGreaterThan(0);
    expect(forbidden.length).toBeGreaterThanOrEqual(5);
    for (const rel of PAGES) {
      const lines = section(rel, "imports");
      const body = lines.join("\n");
      for (const entry of entries) {
        expect(body.includes(`\`${entry}\``), `${rel} entry ${entry}`).toBe(true);
      }
      for (const entry of FRAMEWORK_TEST_ONLY_ENTRIES) {
        expect(body.includes(`\`${entry}\``), `${rel} test-only entry ${entry}`).toBe(true);
      }
      for (const name of forbidden) {
        expect(hasCell(lines, name), `${rel} forbidden ${name}`).toBe(true);
      }
      expect(body, rel).toContain("/internal");
    }
  });

  it("each page links every ConformanceErrorCodes value to an anchor that exists in both errors pages, and names no other code", () => {
    const codes: string[] = Object.values(ConformanceErrorCodes);
    const declared = [...text("docs/api/errors.md").matchAll(/^### CONFORMANCE:/gm)].length;
    expect(codes.length).toBe(declared);
    expect(codes.length).toBeGreaterThan(0);
    const errorsPages = [text("docs/api/errors.md"), text("docs/fr/api/errors.md")];
    for (const rel of PAGES) {
      const prefix = rel === EN ? "/api/errors#" : "/fr/api/errors#";
      const body = section(rel, "errors").join("\n");
      for (const code of codes) {
        const anchor = code.toLowerCase().replace(/[:_]/g, "-");
        expect(body.includes(`[\`${code}\`](${prefix}${anchor})`), `${rel} links ${code}`).toBe(
          true,
        );
        for (const errorsPage of errorsPages) {
          expect(errorsPage.includes(`{#${anchor}}`), `${rel} ${code} anchor`).toBe(true);
        }
      }
      const named = [...text(rel).matchAll(/CONFORMANCE:[A-Z_]+/g)].map((match) => match[0]);
      expect(
        named.filter((code) => !codes.includes(code)),
        `${rel} names an unknown code`,
      ).toEqual([]);
    }
  });

  it("each page holds at least two ts check fences that compile and use describePluginConformance", () => {
    for (const rel of PAGES) {
      const fences = checkFencesOf(rel);
      expect(fences.length, rel).toBeGreaterThanOrEqual(2);
      expect(checkFences(fences), rel).toEqual([]);
      expect(
        fences.some((fence) => fence.code.includes("describePluginConformance")),
        `${rel} uses describePluginConformance`,
      ).toBe(true);
      for (const fence of fences) {
        const where = `${rel}:${fence.line}`;
        expect(AS_CAST.test(fence.code), `${where} as cast`).toBe(false);
        expect(NON_NULL.test(fence.code), `${where} non-null`).toBe(false);
        expect(LOOSE_TYPE.test(fence.code), `${where} loose type`).toBe(false);
        expect(UNDERSCORE_FIELD.test(fence.code), `${where} underscore field`).toBe(false);
      }
    }
  });

  it("the FR page keeps the section ids, the table rows and the fences of the EN page", () => {
    const en = ids(EN);
    expect(en.length).toBeGreaterThan(0);
    for (const id of REQUIRED_IDS) {
      expect(en, EN).toContain(id);
      expect(ids(FR), FR).toContain(id);
    }
    expect(ids(FR)).toEqual(en);
    expect(headingCount(FR)).toBe(headingCount(EN));
    expect(tableRowCount(EN)).toBeGreaterThan(0);
    expect(tableRowCount(FR)).toBe(tableRowCount(EN));
    const fences = (rel: string): string[] =>
      extractFences(text(rel), rel).map((fence) => `${fence.language}\n${fence.code}`);
    expect(checkFencesOf(EN).length).toBeGreaterThan(0);
    expect(checkFencesOf(FR).length).toBe(checkFencesOf(EN).length);
    expect(fences(FR)).toEqual(fences(EN));
  });

  it("CONTRIBUTING rule 4 points at the conformance guide", () => {
    expect(mentions(rule(4), GUIDE)).toBe(true);
    expect(existsSync(path.join(root, GUIDE))).toBe(true);
  });

  it("the package profile skips exactly the checks of checkPluginRules", () => {
    const skipped = pluginOnlyChecks();
    const ran = CONFORMANCE_CHECK_IDS.filter((id) => !skipped.includes(id));
    expect(skipped.length).toBeGreaterThanOrEqual(5);
    expect(ran.length).toBeGreaterThan(0);
    const spans = (sentence: string, keys: readonly string[]): boolean =>
      keys.every((key) => sentence.includes(`\`${key}\``));
    const verbs: Record<string, { skips: RegExp; runs: RegExp }> = {
      [EN]: { skips: /\bskips\b/, runs: /\bruns\b/ },
      [FR]: { skips: /\bignore\b/, runs: /\bexécute\b/ },
    };
    for (const rel of PAGES) {
      const body = section(rel, "cli").join(" ");
      expect(body, rel).toContain("`package`");
      expect(body, rel).toContain("`plugin`");
      const sentences = body.split(/(?<=\.)\s+/);
      const skipAt = sentences.findIndex((sentence) => spans(sentence, skipped));
      const runAt = sentences.findIndex((sentence) => spans(sentence, ran));
      const skips = sentences[skipAt];
      const runs = sentences[runAt];
      expect(skips, `${rel} lists the skipped checks`).toBeDefined();
      expect(runs, `${rel} lists the checks that run`).toBeDefined();
      expect(skips ?? "", `${rel} names profile package in the skips sentence`).toContain(
        "`package`",
      );
      expect(skips ?? "", `${rel} skips verb`).toMatch(verbs[rel]?.skips ?? /^$/);
      expect(runs ?? "", `${rel} runs verb`).toMatch(verbs[rel]?.runs ?? /^$/);
      expect(
        `${sentences[runAt - 1] ?? ""} ${runs ?? ""}`,
        `${rel} names profile package near the runs sentence`,
      ).toContain("`package`");
      for (const id of ran) expect(skips ?? "", `${rel} skips ${id}`).not.toContain(`\`${id}\``);
      for (const id of skipped) expect(runs ?? "", `${rel} runs ${id}`).not.toContain(`\`${id}\``);
    }
  });

  it("both pages document the entries", () => {
    const pages = [
      {
        page: EN,
        words: ["asks no package for them", "throws"],
        link: "(/kit/custom-module#contract-entries)",
      },
      {
        page: FR,
        words: ["ne demande aucun paquet", "lance une erreur"],
        link: "(/fr/kit/custom-module#contract-entries)",
      },
    ];
    for (const { page, words, link } of pages) {
      const body = section(page, "imports").join("\n");
      const needles = ["`#gwen/visual`", "`#gwen/hud`", "Vitest", link, ...words];
      expect(
        needles.filter((needle) => !body.includes(needle)),
        page,
      ).toEqual([]);
    }
  });

  it("both pages accept any section", () => {
    const sentences: readonly (readonly [string, string])[] = [
      [
        EN,
        "A package that imports `#gwen/visual` lists a `@gwenjs/*` package in its `dependencies`, `peerDependencies` or `devDependencies`. The server build and Vitest then bundle it, so the entry resolves there too. `peers` counts such an import in `src` as a use of the `@gwenjs/core` peer.",
      ],
      [
        FR,
        "Un paquet qui importe `#gwen/visual` liste un paquet `@gwenjs/*` dans ses `dependencies`, `peerDependencies` ou `devDependencies`. Le build serveur et Vitest l'incluent alors dans leur bundle, et l'entrée s'y résout aussi. `peers` compte un tel import dans `src` comme un usage du peer `@gwenjs/core`.",
      ],
    ];
    for (const [page, sentence] of sentences) {
      expect(section(page, "imports").join("\n"), page).toContain(sentence);
    }
  });

  it("both pages say that CSS is not checked", () => {
    const sentences: readonly (readonly [string, string])[] = [
      [EN, "Only script code is checked, not CSS."],
      [FR, "Seul le code des scripts est vérifié, pas le CSS."],
    ];
    for (const [page, sentence] of sentences) {
      const row = section(page, "static-checks").find((line) =>
        line.startsWith("| `side-effects` |"),
      );
      expect(row ?? "", page).toContain(sentence);
    }
  });

  it("guide pages name kit", () => {
    for (const page of PAGES) {
      const lines = text(page).split("\n");
      const usage = lines.filter((line) => line.startsWith("pnpm exec gwen-conformance check"));
      expect(usage, page).toEqual([
        "pnpm exec gwen-conformance check [--profile plugin|package|framework|kit] [--write] [--lockfile-base <ref>]",
      ]);
      const manifest = lines.filter((line) => line.startsWith("| `manifest` |"));
      expect(manifest, page).toEqual([expect.stringContaining('`"kit"`')]);
    }
  });

  it("guides and error texts name profile kit", () => {
    const corrected = [
      "IMPORT_FOREIGN_PLUGIN",
      "IMPORT_UNDECLARED",
      "INVALID_SPEC",
      "MANIFEST",
      "SIDE_EFFECTS",
    ];
    for (const rel of ["docs/api/errors.md", "docs/fr/api/errors.md"]) {
      for (const code of corrected) {
        const entry = text(rel).split(`### CONFORMANCE:${code} `)[1]?.split("\n### ")[0] ?? "";
        expect(entry, `${rel} ${code}`).toMatch(/`"?kit"?`/);
      }
    }
    for (const rel of PAGES) {
      const rows = section(rel, "static-checks").filter((line) => line.startsWith("| `"));
      for (const row of rows) {
        const cells = row.split("|");
        expect(cells[3] ?? "", `${rel} profile of ${cells[1]}`).toContain("`kit`");
      }
      const exportsRow = rows.find((line) => line.startsWith("| `exports` |")) ?? "";
      expect(exportsRow.split("|")[2] ?? "", `${rel} exports row`).toContain("`kit`");
    }
    const readme = text("packages/plugin-conformance/README.md");
    expect(readme).toContain("- `kit-entries`");
    expect(readme).toContain("`KIT_ENTRY`");
  });

  it("both pages and the README name the module faults", () => {
    const EN_FAULTS = [
      "`./module` loads",
      "two optional peers",
      "a required package",
      "human choice",
    ];
    const FR_FAULTS = [
      "`./module` charge",
      "deux peers optionnels",
      "un paquet obligatoire",
      "choix humain",
    ];
    const row = (rel: string, start: string): string =>
      text(rel)
        .split("\n")
        .find((line) => line.startsWith(start)) ?? "";
    const entry = (rel: string): string =>
      text(rel).split("### CONFORMANCE:KIT_ENTRY ")[1]?.split("\n### ")[0] ?? "";
    const places: ReadonlyArray<readonly [string, string, readonly string[]]> = [
      [EN, row(EN, "| `kit-entries` | Follows"), EN_FAULTS],
      [FR, row(FR, "| `kit-entries` | Suit"), FR_FAULTS],
      ["docs/api/errors.md", entry("docs/api/errors.md"), EN_FAULTS],
      ["docs/fr/api/errors.md", entry("docs/fr/api/errors.md"), FR_FAULTS],
      ["README", row("packages/plugin-conformance/README.md", "- `kit-entries`"), EN_FAULTS],
    ];
    for (const [place, body, expected] of places) {
      expect(
        expected.filter((phrase) => !body.includes(phrase)),
        place,
      ).toEqual([]);
    }
  });

  it("the pages and the README document kit-names", () => {
    const EN_LIMITS = ["is not a literal", "`defineInputSchema`"];
    const FR_LIMITS = ["n'est pas un littéral", "`defineInputSchema`"];
    const row = (rel: string, start: string): string =>
      text(rel)
        .split("\n")
        .find((line) => line.startsWith(start)) ?? "";
    const entry = (rel: string): string =>
      text(rel).split("### CONFORMANCE:KIT_NAME {#conformance-kit-name}")[1]?.split("\n### ")[0] ??
      "";
    const places: ReadonlyArray<readonly [string, string, readonly string[]]> = [
      [EN, row(EN, "| `kit-names` |"), EN_LIMITS],
      [FR, row(FR, "| `kit-names` |"), FR_LIMITS],
      ["docs/api/errors.md", entry("docs/api/errors.md"), EN_LIMITS],
      ["docs/fr/api/errors.md", entry("docs/fr/api/errors.md"), FR_LIMITS],
      ["README", row("packages/plugin-conformance/README.md", "- `kit-names`"), EN_LIMITS],
    ];
    for (const [place, body, expected] of places) {
      expect(
        expected.filter((phrase) => !body.includes(phrase)),
        place,
      ).toEqual([]);
    }
  });

  it("each page says that profile kit refuses a kept define", () => {
    const places: ReadonlyArray<readonly [string, readonly string[]]> = [
      [
        EN,
        ["Profile `kit` also refuses a kept `define*`", "`/* @__PURE__ */`", "inside a function"],
      ],
      [
        FR,
        [
          "Le profil `kit` refuse aussi un `define*` conservé",
          "`/* @__PURE__ */`",
          "dans une fonction",
        ],
      ],
    ];
    for (const [page, expected] of places) {
      const rows = section(page, "static-checks");
      const row = rows.find((line) => line.startsWith("| `side-effects` |")) ?? "";
      expect(
        expected.filter((phrase) => !row.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("both pages give the drawing recipe", () => {
    const recipe = [
      "gwen.config.ts",
      'from "@gwenjs/plugin-conformance/drawing-page"',
      "drawingPage(visual)",
      'defineScene("drawing-cover", () => {}, { overlay: "modal" })',
      "playwright.config.ts",
      "../../node_modules/.bin/gwen build && ../../node_modules/.bin/gwen preview",
      'from "@gwenjs/plugin-conformance/drawing"',
      "DRAWING_VIEWPORT",
      "deviceScaleFactor: density",
      "for (const density of [1, 2])",
      "checkDrawing(page, { density })",
    ];
    for (const page of PAGES) {
      const body = section(page, "drawing").join("\n");
      expect(
        recipe.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
      expect(body, page).not.toContain("drawingCover");
    }
  });

  it("both pages give the screen text recipe", () => {
    const recipe = [
      "`@gwenjs/plugin-conformance/hud-page`",
      "`hudPage(hud)`",
      "main scene",
      "`@gwenjs/plugin-conformance/hud`",
      "`checkHud(page, { density })`",
      "`DRAWING_VIEWPORT`",
      "1 and 2",
      "`corner`",
      "`same-name`",
      "`stack`",
      "`empty`",
      "`set-again`",
    ];
    const french: Record<string, string> = {
      "main scene": "scène principale",
      "1 and 2": "1 et 2",
    };
    for (const page of PAGES) {
      const body = section(page, "hud").join("\n");
      expect(
        recipe
          .map((phrase) => (page === FR ? (french[phrase] ?? phrase) : phrase))
          .filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
      const headings = ids(page);
      expect(headings[headings.indexOf("drawing") + 1], page).toBe("hud");
    }
  });

  it("both pages give the clock recipe", () => {
    const recipe = [
      "`@gwenjs/plugin-conformance/clock-page`",
      "`clockPage(play)`",
      "main scene",
      "`@gwenjs/plugin-conformance/clock`",
      "`checkClock(page, { density })`",
      "`DRAWING_VIEWPORT`",
      "1 and 2",
      "`CONFORMANCE:DRAWING`",
      "- `speed-1`",
      "- `speed-half`",
      "- `speed-0`",
      // The limit: only a clip in game time has one answer.
      "a slow CI gets the same answer for a clip that follows the game time",
      "wall clock",
      "until the screenshot",
      "by chance be back on the first cell",
      // The check waits as long as Playwright does by default: the test would be cut first.
      "not over after 30 s",
      '`the case "speed-1" never ends`',
      "`test.setTimeout(90_000);`",
    ];
    const french: Record<string, string> = {
      "main scene": "scène principale",
      "1 and 2": "1 et 2",
      "a slow CI gets the same answer for a clip that follows the game time":
        "une CI lente obtient la même réponse pour un clip qui suit le temps de jeu",
      "wall clock": "horloge murale",
      "until the screenshot": "jusqu'à la capture",
      "by chance be back on the first cell": "par hasard être revenu à la première case",
      "not over after 30 s": "n'est pas fini après 30 s",
    };
    for (const page of PAGES) {
      const body = section(page, "clock").join("\n");
      expect(
        recipe
          .map((phrase) => (page === FR ? (french[phrase] ?? phrase) : phrase))
          .filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
      const headings = ids(page);
      expect(headings[headings.indexOf("hud") + 1], page).toBe("clock");
      expect(section(page, "errors").join("\n"), page).toContain("`checkHud`, `checkClock`");
    }
  });

  it("both pages bring the renderer and the pictures to the clock app", () => {
    const listed = ["`modules: [renderer(), sprite()]`", "`@gwenjs/sprite/module`"];
    for (const page of PAGES) {
      const body = section(page, "clock").join("\n");
      expect(
        listed.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("both pages install the pictures of the clock suite from the stack", () => {
    const listed = [
      "`--publish https://github.com/gwenjs/sprite`",
      '`--cmd "pnpm add -D @gwenjs/cli @gwenjs/sprite"`',
      "](#drawing)",
    ];
    const never: Record<string, string> = {
      [EN]: "Never commit",
      [FR]: "Ne commitez jamais",
    };
    for (const page of PAGES) {
      const body = section(page, "clock").join("\n");
      expect(
        [...listed, never[page] ?? ""].filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("both pages list the life cases", () => {
    const listed = [
      "`owners`",
      "`leaves`",
      "`sleeps`",
      "`pool`",
      "`modal`",
      "`viewports`",
      "`click`",
      "// src/scenes/cover.ts",
      'defineScene("hud-cover", () => {}, { overlay: "modal" })',
    ];
    const without: Record<string, readonly [string, string]> = {
      [EN]: ["without `under.ts`.", "without `cover.ts`"],
      [FR]: ["sans `under.ts`.", "sans `cover.ts`"],
    };
    for (const page of PAGES) {
      const body = section(page, "hud").join("\n");
      expect(
        listed.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
      const [said, unsaid] = without[page] ?? ["", ""];
      expect(body, page).toContain(said);
      expect(body, page).not.toContain(unsaid);
    }
  });

  it("both pages list the written text cases", () => {
    const listed = ["escaped", "spaces", "newline", "no-wrap"];
    for (const page of PAGES) {
      const lines = section(page, "hud");
      expect(
        listed.filter((name) => !lines.some((line) => line.startsWith(`- \`${name}\``))),
        page,
      ).toEqual([]);
    }
  });

  it("both pages say how to run the recipe", () => {
    const written = "`.gwen/`, `dist/`, `tsconfig.json`";
    const stack = [
      "`stack-tarballs`",
      "`--publish https://github.com/gwenjs/cli`",
      "`scripts/stack/registry.mjs run`",
    ];
    const places: ReadonlyArray<readonly [string, readonly string[]]> = [
      [
        EN,
        [
          "`pnpm exec gwen` is not found",
          "`gwen build` writes",
          written,
          "`.gitignore`",
          "must leave this folder out",
          ...stack,
        ],
      ],
      [
        FR,
        [
          "`pnpm exec gwen` est introuvable",
          "`gwen build` écrit",
          written,
          "`.gitignore`",
          "devez retirer ce dossier",
          ...stack,
        ],
      ],
    ];
    for (const [page, expected] of places) {
      const body = section(page, "drawing").join("\n");
      expect(
        expected.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("both pages keep the cli out of the drawing devDependencies", () => {
    const kept = ["`@gwenjs/plugin-conformance`", "`@gwenjs/app`", "`@playwright/test`"];
    const places: ReadonlyArray<readonly [string, readonly string[]]> = [
      [EN, ["`package.json` only gets the script", "the lockfile does not change for the CLI"]],
      [FR, ["`package.json` reçoit seulement le script", "le lockfile ne change pas pour la CLI"]],
    ];
    for (const [page, expected] of places) {
      const lines = section(page, "drawing");
      const paragraph = lines.find((line) => line.includes("`tests/drawing/`")) ?? "";
      expect(
        kept.filter((name) => !paragraph.includes(name)),
        page,
      ).toEqual([]);
      expect(paragraph, page).toContain("`devDependencies`");
      expect(paragraph, page).not.toContain("@gwenjs/cli");
      const body = lines.join("\n");
      expect(
        expected.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("both pages add the cli only in the ci copy", () => {
    const command = '`--cmd "pnpm add -D @gwenjs/cli"`';
    const places: ReadonlyArray<readonly [string, readonly string[]]> = [
      [
        EN,
        [
          "just before the suite",
          command,
          "throw-away copy",
          "Never commit that change",
          "would have to publish the CLI first",
          "`plugin-conformance.yml` needs no `publish`",
        ],
      ],
      [
        FR,
        [
          "juste avant la suite",
          command,
          "copie jetable",
          "Ne commitez jamais ce changement",
          "devrait d'abord publier la CLI",
          "`plugin-conformance.yml` n'a pas besoin de `publish`",
        ],
      ],
    ];
    for (const [page, expected] of places) {
      const body = section(page, "drawing").join("\n");
      expect(
        expected.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("both pages say the drawing folder is free", () => {
    const places: ReadonlyArray<readonly [string, readonly string[]]> = [
      [EN, ["is only an example", "import rules on `tests/`", "two levels deep"]],
      [FR, ["n'est qu'un exemple", "règles d'import sur `tests/`", "deux niveaux"]],
    ];
    for (const [page, expected] of places) {
      const body = section(page, "drawing").join("\n");
      expect(
        [...expected, "`fixtures/app-drawing/`", "`../../node_modules/.bin/gwen`"].filter(
          (phrase) => !body.includes(phrase),
        ),
        page,
      ).toEqual([]);
    }
  });

  it("both pages serve the drawing recipe on port 4191", () => {
    for (const page of PAGES) {
      const body = section(page, "drawing").join("\n");
      expect(body, page).toContain('use: { baseURL: "http://127.0.0.1:4191" },');
      expect(body, page).toContain('gwen preview --port 4191",');
      expect(body, page).not.toContain("4173");
    }
  });

  it("both pages refuse another program on the port", () => {
    const places: ReadonlyArray<readonly [string, string]> = [
      [EN, "another program on the port would pass for the game"],
      [FR, "un autre programme sur le port passerait pour le jeu"],
    ];
    for (const [page, reason] of places) {
      const body = section(page, "drawing").join("\n");
      const codes = extractFences(body, page).map((fence) => fence.code);
      const game = codes.find((code) => code.startsWith("// gwen.config.ts")) ?? "";
      const runner = codes.find((code) => code.startsWith("// playwright.config.ts")) ?? "";
      expect(game, page).toContain('vite: { preview: { host: "127.0.0.1", strictPort: true } }');
      expect(runner, page).toContain("wait: { stdout: /Preview ready at/ }");
      expect(runner, page).not.toMatch(/\burl\b/);
      expect(body, page).not.toContain("reuseExistingServer");
      expect(body, page).toContain(reason);
    }
  });

  it("both pages say to commit the files gwen build writes", () => {
    const places: ReadonlyArray<readonly [string, readonly string[]]> = [
      [EN, ["Commit `tsconfig.json` and `.gitignore`, formatted", "The next build leaves them"]],
      [
        FR,
        ["Commitez `tsconfig.json` et `.gitignore`, formatés", "Le build suivant les laisse tels"],
      ],
    ];
    for (const [page, expected] of places) {
      const body = section(page, "drawing").join("\n");
      expect(
        expected.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("both pages list the picture cases", () => {
    const names = [
      "picture-frame",
      "picture-opacity",
      "picture-rotation",
      "picture-scale",
      "picture-pixelated",
      "picture-order",
      "size-none",
      "size-side",
      "size-repeat",
      "size-set",
    ].map((name) => `\`${name}\``);
    for (const page of PAGES) {
      const body = section(page, "drawing").join("\n");
      expect(
        names.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
    expect(text("packages/plugin-conformance/README.md")).not.toContain("Pictures are not checked");
  });

  it("both pages list the paint and order cases", () => {
    const names = [
      "picture-flip-x",
      "picture-flip-y",
      "picture-tint",
      "picture-repeat",
      "picture-anchor",
      "picture-smooth",
      "tint-turned",
      "reorder",
      "picture-reorder",
    ].map((name) => `\`${name}\``);
    const places = [
      {
        page: EN,
        rule: [
          "between the texels around it",
          "540 pixels differ by more than 24, at density 1, by up to 104 of 255",
          "`probe-1.log`, not in this repository",
        ],
        dropped: ["not checked yet", "2,304"],
      },
      {
        page: FR,
        rule: [
          "entre les texels qui l'entourent",
          "540 pixels diffèrent de plus de 24, à la densité 1, jusqu'à 104 sur 255",
          "`probe-1.log`, hors de ce dépôt",
        ],
        dropped: ["pas encore vérifié", "2 304"],
      },
    ];
    for (const { page, rule, dropped } of places) {
      const body = section(page, "drawing").join("\n");
      expect(
        [...names, ...rule].filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
      expect(
        dropped.filter((phrase) => body.includes(phrase)),
        page,
      ).toEqual([]);
    }
    const readme = text("packages/plugin-conformance/README.md");
    expect(readme).toContain(
      "flips, tint, repeat, anchor, smooth pictures and an `order` set later",
    );
    expect(readme).not.toContain("not checked yet");
  });

  it("both pages list the new drawing cases", () => {
    const added = ["`pool-no-transform`", "`modal-pool-no-transform`", "`woke`", "`reused`"];
    for (const page of PAGES) {
      const body = section(page, "drawing").join("\n");
      expect(
        added.filter((name) => !body.includes(name)),
        page,
      ).toEqual([]);
    }
  });

  it("both pages give the scene under the page", () => {
    const scene =
      'export const Under = defineScene("drawing-under", drawingPage(visual), { keepAlive: true });';
    const added = ["// src/scenes/under.ts", "`scene-sleep`", "`picture-frame-repeat`"];
    for (const page of PAGES) {
      const body = section(page, "drawing").join("\n");
      expect(
        [...added, scene].filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("both pages say what is set on a shown look", () => {
    const places: ReadonlyArray<readonly [string, string]> = [
      [EN, "Size, frame, opacity, tint and colour are also set on a look already on the screen"],
      [
        FR,
        "La taille, le cadre, l'opacité, la teinte et la couleur sont aussi donnés à un visuel déjà à l'écran",
      ],
    ];
    for (const [page, sentence] of places) {
      expect(section(page, "drawing").join("\n"), page).toContain(sentence);
    }
  });

  it("both pages list the late set cases", () => {
    const added = [
      "`picture-late-size`",
      "`picture-late-frame`",
      "`picture-late-opacity`",
      "`picture-late-tint`",
      "`box-late-size`",
      "`box-late-color`",
    ];
    for (const page of PAGES) {
      const body = section(page, "drawing").join("\n");
      expect(
        added.filter((name) => !body.includes(name)),
        page,
      ).toEqual([]);
    }
  });

  it("both pages say what the stretch cases prove", () => {
    const list = "`picture-svg-stretch`, `picture-svg-bands`.";
    const places: ReadonlyArray<readonly [string, readonly string[]]> = [
      [
        EN,
        [
          list,
          "`picture-svg-stretch` draws an SVG that says its size at another ratio than its own",
          "it proves that the picture fills its box",
          "it proves that the sides the file keeps around its `viewBox` are drawn too",
          "draw the file at its own size on a canvas, then stretch the canvas",
          "never write `preserveAspectRatio` in the file",
        ],
      ],
      [
        FR,
        [
          list,
          "`picture-svg-stretch` dessine un SVG qui a une taille à un autre rapport que le sien",
          "il prouve que l'image remplit sa boîte",
          "il prouve que les côtés que le fichier garde autour de son `viewBox` sont aussi dessinés",
          "dessinez le fichier à sa taille sur un canvas, puis étirez le canvas",
          "n'écrivez jamais `preserveAspectRatio` dans le fichier",
        ],
      ],
    ];
    for (const [page, phrases] of places) {
      const body = section(page, "drawing").join("\n");
      expect(
        phrases.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("the pages name the unseen calls", () => {
    const unseen: ReadonlyArray<readonly [string, readonly string[]]> = [
      [
        EN,
        [
          "a method of an object",
          "`new Foo()`",
          "`(0, f)()`",
          "a tagged template",
          "`var` in a nested block",
        ],
      ],
      [
        FR,
        [
          "une méthode d'objet",
          "`new Foo()`",
          "`(0, f)()`",
          "un gabarit étiqueté",
          "`var` dans un bloc imbriqué",
        ],
      ],
    ];
    for (const [page, calls] of unseen) {
      // One sentence for all of them
      const sentence =
        text(page)
          .split(/(?<=\.)\s/)
          .find((each) => each.includes("`(0, f)()`")) ?? "";
      for (const call of calls) expect(sentence, page).toContain(call);
    }
  });

  /** The first line of `rel` that starts with `start`. */
  const lineOf = (rel: string, start: string): string =>
    text(rel)
      .split("\n")
      .find((line) => line.startsWith(start)) ?? "";
  const README = "packages/plugin-conformance/README.md";

  it("the pages and the README document free-names", () => {
    const places: ReadonlyArray<readonly [string, string, readonly string[]]> = [
      [EN, "| `free-names` | A", ["`useInput`", "`@gwenjs/input`", "is not seen"]],
      [FR, "| `free-names` | Un", ["`useInput`", "`@gwenjs/input`", "n'est pas vu"]],
      [README, "- `free-names`", ["`FREE_NAME`", "`useInput`", "is not seen"]],
    ];
    for (const [page, start, expected] of places) {
      const line = lineOf(page, start);
      expect(
        expected.filter((phrase) => !line.includes(phrase)),
        page,
      ).toEqual([]);
    }
    for (const page of PAGES) {
      expect(lineOf(page, "| `free-names` | [`CONFORMANCE:FREE_NAME`]("), page).not.toBe("");
    }
  });

  it("the pages and the README say when the vite rule loads", () => {
    const EN_LOAD =
      "loaded when a built file contains one of the words the rule reads, even in a comment";
    const places: ReadonlyArray<readonly [string, string, string]> = [
      [EN, "| `compiled` | Every", EN_LOAD],
      [
        FR,
        "| `compiled` | Chaque",
        "chargée quand un fichier compilé contient un des mots que la règle lit, même dans un commentaire",
      ],
      [README, "- `compiled`", EN_LOAD],
    ];
    for (const [page, start, phrase] of places) {
      expect(lineOf(page, start), page).toContain(phrase);
    }
  });

  it("both pages say that an uncompiled package passed before", () => {
    const places: ReadonlyArray<readonly [string, string]> = [
      [
        EN,
        "A plugin or a kit not built by `gwenLibrary()` passed before, and now gets `CONFORMANCE:NOT_COMPILED`.",
      ],
      [
        FR,
        "Un plugin ou un kit non compilé par `gwenLibrary()` passait avant, et reçoit maintenant `CONFORMANCE:NOT_COMPILED`.",
      ],
    ];
    for (const [page, sentence] of places) {
      expect(section(page, "static-checks").join("\n"), page).toContain(sentence);
    }
  });

  it("backdrop page recipe", () => {
    const recipe: Record<string, readonly string[]> = {
      [EN]: ["main scene is `backdropPage(backdrop, visual)`"],
      [FR]: ["scène principale est `backdropPage(backdrop, visual)`"],
    };
    const named = [
      "`@gwenjs/plugin-conformance/backdrop-page`",
      "`#gwen/backdrop`",
      "`globalThis.__gwenBackdrop(name)`",
      "`map-0.75`",
      "`map-2`",
    ];
    for (const page of PAGES) {
      const body = section(page, "backdrop").join("\n");
      expect(
        [...named, ...(recipe[page] ?? [])].filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
      const headings = ids(page);
      expect(headings[headings.indexOf("clock") + 1], page).toBe("backdrop");
      expect(section(page, "imports").join("\n"), page).toContain(
        page === FR ? "`#gwen/hud` ou `#gwen/backdrop`" : "`#gwen/hud` or `#gwen/backdrop`",
      );
    }
  });

  it("backdrop check recipe", () => {
    const named = [
      "`checkBackdrop(page, { density })`",
      "`@gwenjs/plugin-conformance/backdrop`",
      "`DRAWING_VIEWPORT`",
      "`CONFORMANCE:DRAWING`",
      "- `map`",
    ];
    const later: Record<string, string> = { [EN]: "comes later", [FR]: "plus tard" };
    for (const page of PAGES) {
      const body = section(page, "backdrop").join("\n");
      expect(
        named.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
      expect(body, page).not.toContain(later[page]);
      expect(section(page, "errors").join("\n"), page).toContain("`checkClock`, `checkBackdrop`");
    }
  });

  it("page takes visual", () => {
    const named = [
      "`backdropPage(backdrop, visual)`",
      "`#gwen/visual`",
      "`order-front`",
      "`order-same`",
      "`order-style`",
    ];
    const kinds: Record<string, string> = {
      [EN]: "`big`, `order`, `early`, `split`, `wrong` or `owner`",
      [FR]: "`big`, `order`, `early`, `split`, `wrong` ou `owner`",
    };
    const readme = text("packages/plugin-conformance/README.md");
    const bodies: ReadonlyArray<readonly [string, string, string]> = [
      ...PAGES.map((page) => [page, section(page, "backdrop").join("\n"), page] as const),
      [README, readme.split("\n## Backdrop page\n")[1]?.split("\n## ")[0] ?? "", EN],
    ];
    for (const [page, body, language] of bodies) {
      expect(
        [...named, kinds[language] ?? ""].filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("backdrop docs of a page with no visual", () => {
    const readme = text("packages/plugin-conformance/README.md");
    const page = readme.split("\n## Backdrop page\n")[1]?.split("\n## ")[0] ?? "";
    const english = "a step that uses a missing `visual` gets its error as finding";
    const rows = [
      [README, page, english],
      [EN, section(EN, "backdrop").join("\n"), english],
      [
        FR,
        section(FR, "backdrop").join("\n"),
        "une étape qui utilise un `visual` absent reçoit son erreur comme constat",
      ],
    ] as const;
    for (const [file, body, sentence] of rows) {
      expect(body, file).toContain(sentence);
      expect(body, file).not.toContain("no-visual");
    }
  });

  it("backdrop only recipe", () => {
    const kinds = [...new Set(Object.keys(STEPS).map((step) => step.split("-")[0]))].map(
      (kind) => `\`${kind}\``,
    );
    const listed = (or: string): string => `${kinds.slice(0, -1).join(", ")} ${or} ${kinds.at(-1)}`;
    const readme = text("packages/plugin-conformance/README.md");
    const use =
      "`only` is for the repair of a renderer. The test of a renderer gives no `only`, so that it plays all the steps.";
    const rows = [
      [EN, section(EN, "backdrop").join("\n"), "or", use],
      [
        FR,
        section(FR, "backdrop").join("\n"),
        "ou",
        "`only` sert à réparer un renderer. Le test d'un renderer ne donne pas d'`only`, pour jouer toutes les étapes.",
      ],
      ["README", readme.split("\n## Backdrop page\n")[1]?.split("\n## ")[0] ?? "", "or", use],
    ] as const;
    for (const [page, body, or, sentence] of rows) {
      const named = ["`checkBackdrop(page, { density, only })`", listed(or), sentence];
      expect(
        named.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("backdrop gap and turn recipe", () => {
    const named = ["`gap-1.5`", "`gap-3.7`", "`gap-0.9`", "`turn-1`", "`turn-1.5`"];
    for (const page of PAGES) {
      const body = section(page, "backdrop").join("\n");
      expect(
        [...named, "\n- `gap`", "\n- `turn`"].filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("backdrop layers recipe", () => {
    const parallax = ["1", "2", "world-1", "world-2", "aligned"].map((end) => `parallax-${end}`);
    const far = ["x", "y", "both"].flatMap((axis) => [
      `scenery-${axis}-before`,
      `scenery-${axis}-after`,
    ]);
    const steps = [...parallax, "scenery-one", ...far, "big-first", "big-last"];
    const kinds = ["parallax", "scenery", "big"].map((kind) => `\n- \`${kind}\``);
    const named = [...steps.map((step) => `\`${step}\``), ...kinds];
    for (const page of PAGES) {
      const body = section(page, "backdrop").join("\n");
      expect(
        named.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("owner steps on the page", () => {
    const steps = ["left", "scene", "asleep", "pooled", "moved"].map((end) => `\`owner-${end}\``);
    for (const page of PAGES) {
      const body = section(page, "backdrop").join("\n");
      expect(
        [...steps, "\n- `owner`"].filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
    const readme = text("packages/plugin-conformance/README.md");
    expect(steps.filter((step) => !readme.includes(step))).toEqual([]);
  });

  it("early and split steps on the page", () => {
    const steps = ["early-set", "split-early", "split-late"].map((step) => `\`${step}\``);
    // The picture that `checkBackdrop` holds, and what its target then needs.
    const named = [...steps, "`backdrop-late.png`", "`BackdropTarget`", "`route`", "`unroute`"];
    const held = "`checkBackdrop` holds it itself, then serves a picture of its own";
    const playwright = "A `Page` of Playwright is one, with no cast.";
    // The steps that use `visual`.
    const looks =
      "`order-front`, `order-style`, `split-early` and `split-late` add looks of `#gwen/visual`.";
    const said: Record<string, readonly string[]> = {
      [EN]: [held, playwright, looks],
      [FR]: [
        "`checkBackdrop` le retient lui-même, puis sert une image à lui",
        "Une `Page` de Playwright en est un, sans cast.",
        "`order-front`, `order-style`, `split-early` et `split-late` ajoutent des apparences de `#gwen/visual`.",
      ],
    };
    const readme = text("packages/plugin-conformance/README.md");
    const page = readme.split("\n## Backdrop page\n")[1]?.split("\n## ")[0] ?? "";
    const inReadme = [...named, held, playwright, "`early`", "`split`"];
    expect(inReadme.filter((phrase) => !page.includes(phrase))).toEqual([]);
    for (const file of PAGES) {
      const body = section(file, "backdrop").join("\n");
      const phrases = [...named, ...(said[file] ?? []), "\n- `early`", "\n- `split`"];
      expect(
        phrases.filter((phrase) => !body.includes(phrase)),
        file,
      ).toEqual([]);
    }
  });

  it("backdrop wrong recipe", () => {
    const steps = ["side", "length", "number", "above", "picture"].map((end) => `\`wrong-${end}\``);
    const link = "[`getTileGridFault`](/api/renderer-core#rules-of-a-backdrop)";
    const frenchLink = "[`getTileGridFault`](/fr/api/renderer-core#regles-d-un-decor)";
    const said: Record<string, readonly string[]> = {
      [EN]: [
        "The suite does not check a wrong map in development, where it throws at the call, or is told once on `engine.errors` for each map.",
        `The author of a renderer writes that test: ${link} of \`@gwenjs/renderer-core\` does the work.`,
      ],
      [FR]: [
        "La suite ne vérifie pas une carte fausse en développement, où elle jette à l'appel, ou est dite une fois sur `engine.errors` pour chaque carte.",
        `L'auteur d'un renderer écrit ce test : ${frenchLink} de \`@gwenjs/renderer-core\` fait le travail.`,
      ],
    };
    for (const page of PAGES) {
      const body = section(page, "backdrop").join("\n");
      expect(
        [...steps, "\n- `wrong`", ...(said[page] ?? [])].filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
    const readme = text("packages/plugin-conformance/README.md");
    const body = readme.split("\n## Backdrop page\n")[1]?.split("\n## ")[0] ?? "";
    expect([...steps, "`wrong`"].filter((phrase) => !body.includes(phrase))).toEqual([]);
  });

  it("backdrop check says what it takes again and where it ends", () => {
    const said: Record<string, readonly string[]> = {
      [EN]: [
        "An `order-*`, `early-set`, `split-*`, `wrong-*` or `owner-*` step is taken again until each pixel it reads is right",
        "After a `fatal` error the game is stopped: the next step is never ready, and the check ends there.",
      ],
      [FR]: [
        "Une étape `order-*`, `early-set`, `split-*`, `wrong-*` ou `owner-*` est reprise jusqu'à ce que chaque pixel qu'elle lit soit juste",
        "Après une erreur `fatal`, le jeu est arrêté : l'étape suivante n'est jamais prête, et la vérification s'arrête là.",
      ],
    };
    for (const page of PAGES) {
      const body = section(page, "backdrop").join("\n");
      expect(
        (said[page] ?? [page]).filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
    }
  });

  it("the README names every backdrop step", () => {
    const readme = text("packages/plugin-conformance/README.md");
    const body = readme.split("\n## Backdrop page\n")[1]?.split("\n## ")[0] ?? "";
    const named = [...Object.keys(STEPS).map((step) => `\`${step}\``), "`useScenery`"];
    expect(named.filter((phrase) => !body.includes(phrase))).toEqual([]);
    // Not all of them: `scenery-*` and `big-*` are not.
    expect(body).not.toContain("named after its zoom");
  });

  it("both pages say what picture-svg proves", () => {
    const sentences: Record<string, string> = {
      [EN]: "`picture-svg` draws an SVG that has a `viewBox` and no size. Each browser sizes such a file its own way: if this case fails, load the pictures with `pictureOf` of `@gwenjs/renderer-core`.",
      [FR]: "`picture-svg` dessine un SVG qui a un `viewBox` et aucune taille. Chaque navigateur dimensionne un tel fichier à sa façon : si ce cas échoue, chargez les images avec `pictureOf` de `@gwenjs/renderer-core`.",
    };
    for (const page of PAGES) {
      const body = section(page, "drawing").join("\n");
      // In the list, at the place it has in `CASES`.
      expect(body, page).toContain("`size-set`, `picture-svg`, `pool-no-transform`");
      expect(body, page).toContain(sentences[page]);
    }
  });

  const ENTRY_SCRIPT = "scripts/stack/registry-entry.mjs";

  /** The workflow section of `page` before the line `heading`, and from that line on. */
  const around = (page: string, heading: string): readonly [string, string] => {
    const lines = section(page, "workflow");
    const at = lines.indexOf(heading);
    return at < 0 ? ["", ""] : [lines.slice(0, at).join("\n"), lines.slice(at).join("\n")];
  };

  it("both pages say what the registry entry check compares", () => {
    const script = text(ENTRY_SCRIPT);
    const constant = (name: string): string =>
      new RegExp(`^const ${name} = "([^"]+)";$`, "m").exec(script)?.[1] ?? "";
    const branch = constant("BRANCH");
    const repository = constant("MODULES").replace("https://github.com/", "");
    const list = /for \(const file of \[([^\]]*)\]\)/.exec(script)?.[1] ?? "";
    const files = [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? "");
    const places = [
      {
        page: EN,
        heading: "### What the job does",
        after: "after the tests",
        words: [
          "a package with no entry passes",
          "nothing was compared and the job does not fail for it",
          "with no token",
          "from a fork",
        ],
        none: "there is no comparison",
      },
      {
        page: FR,
        heading: "### Ce que fait le job",
        after: "après les tests",
        words: [
          "un paquet sans entrée passe",
          "rien n'a été comparé et le job n'échoue pas pour cela",
          "sans jeton",
          "depuis un fork",
        ],
        none: "il n'y a aucune comparaison",
      },
    ];
    for (const { page, heading, after, words, none } of places) {
      const [, body] = around(page, heading);
      const needles = [
        "`gwen`",
        "`provides`",
        "`requires`",
        "`hookNamespace`",
        repository,
        `\`${branch}\``,
        ...files.map((file) => `\`${file}\``),
        "`not compared`",
        ...words,
      ];
      expect(
        needles.filter((needle) => !body.includes(needle)),
        page,
      ).toEqual([]);
      const paragraph = body.split("\n\n").find((block) => block.includes("`registry.json`")) ?? "";
      expect(
        ["`stack: true`", "`repository`", after].filter((needle) => !paragraph.includes(needle)),
        page,
      ).toEqual([]);
      const sentence = body.split(/(?<=\.)\s+/).find((each) => each.includes(none)) ?? "";
      expect(sentence, page).toContain("`stack: false`");
    }
    expect(branch).not.toBe("");
    expect(repository).toMatch(/^[\w-]+\/[\w-]+$/);
    expect(files).toHaveLength(2);
    expect(script).toContain("not compared");
    const step =
      text(WORKFLOW)
        .split(/^ {6}- /m)
        .find((each) => each.includes(ENTRY_SCRIPT)) ?? "";
    expect(step).toContain("inputs.stack && inputs.repository == ''");
    expect(step).toContain("!cancelled()");
    expect(step).not.toMatch(/token|secrets\./i);
  });

  it("both pages say when the registry entry check fails", () => {
    const places = [
      {
        page: EN,
        job: "### What the job does",
        inputs: "### Inputs and secret",
        words: [
          "fails only in the pull request that changes the field",
          "gets a warning",
          "first open a pull request on gwenjs/modules, branch `integration/hooks`, that writes the new value in the entry",
          "once it is merged, run the job again, and merge your plugin after it",
          "between the two merges",
        ],
        pin: "only once its pin moves to a commit that holds it",
      },
      {
        page: FR,
        job: "### Ce que fait le job",
        inputs: "### Entrées et secret",
        words: [
          "n'échoue que dans la pull request qui change le champ",
          "reçoit un avertissement",
          "ouvrez d'abord une pull request sur gwenjs/modules, branche `integration/hooks`, qui écrit la nouvelle valeur dans l'entrée",
          "une fois fusionnée, relancez le job, et fusionnez votre plugin après elle",
          "entre les deux fusions",
        ],
        pin: "qu'une fois son SHA déplacé vers un commit qui la contient",
      },
    ];
    for (const { page, job, inputs, words, pin } of places) {
      const [, body] = around(page, job);
      expect(
        words.filter((phrase) => !body.includes(phrase)),
        page,
      ).toEqual([]);
      const [pinned] = around(page, inputs);
      expect(pinned, page).toContain(pin);
    }
  });
});
