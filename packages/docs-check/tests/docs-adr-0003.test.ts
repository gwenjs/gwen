import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ADR_FILE = "internals-docs/adr/0003-wasm-build-profile.md";
const README_FILE = "internals-docs/README.md";
const SCRIPT_FILE = "scripts/wasm-profile-table.mjs";
const SIZE_FILE = "wasm-size.json";
const CRATE_BUILDS_FILE = "internals-docs/crate-builds.md";
const CARGO_FILE = "Cargo.toml";
const WORKFLOW_FILE = ".github/workflows/wasm-profile-matrix.yml";
const APPLIES_LTO = /`crates\/gwen-core-wasm`[^\n]*\bapplies LTO\b/;
const SIZE_JOB = "actions/runs/49489739781/job/152357057709";
const SOURCE_LINK = "https://github.com/gwenjs/gwen/issues/93#issuecomment-7708078450";

/** The eight rule constants of the script. The ADR must write each with the value the script holds. */
const RULE_CONSTANTS = [
  "P3_BENCH_MAX",
  "P3_BROTLI_MAX",
  "S1_BENCH_MAX",
  "S1_BROTLI_MAX",
  "P2_BENCH_MAX",
  "P2_BROTLI_MAX",
  "S1R_BENCH_MAX",
  "S1R_BROTLI_MAX",
];
/** A claim of the matrix section, and what the workflow line cited after it must hold. */
const MATRIX_CITES: readonly (readonly [claim: string, needle: string])[] = [
  ["workflow_dispatch", "workflow_dispatch:"],
  ["permissions", "contents: read"],
  ["timeout-minutes: 360", "timeout-minutes:"],
  ["variant job", "variant: ["],
  ["does not compile TypeScript", "does not compile TypeScript"],
  ["for `light`", 'P3:S0 P3:S1"'],
  ["`P3:S1R`", 'P3:S1R"'],
  ["for r in 1 2 3", "for r in 1 2 3"],
  ["cmp -s", "cmp -s"],
  ["sha256", "sha256sum"],
  ["--project prod", "--project prod"],
  ["if: always()", "if: always()"],
];
const AXES = ["P1", "P2", "P3", "S0", "S1", "S1R", "L0", "L1"];
/** One table per variant: its data row count and one cell that must be copied unchanged. */
const TABLES = [
  { variant: "physics2d", rows: 10, pinned: "P1:S1 | L0 | 996681" },
  { variant: "physics3d", rows: 10, pinned: "P1:S1 | L0 | 1299583" },
  { variant: "light", rows: 8, pinned: "P3:S0 | L0 | 107882" },
];

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** Each test starts here, so a missing ADR fails on this assertion and not on a read error. */
function readAdr(): string {
  expect(existsSync(path.join(repoRoot, ADR_FILE)), `${ADR_FILE} does not exist`).toBe(true);
  return read(ADR_FILE);
}

/** Lines under `<prefix> <heading>`, up to the next heading of the same or a higher level. */
function part(markdown: string, prefix: string, heading: string): string[] {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === `${prefix} ${heading}`);
  expect(start, `the ADR has no "${prefix} ${heading}" heading`).toBeGreaterThanOrEqual(0);
  const level = prefix.length;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => {
    const match = /^(#+)\s/.exec(line);
    return match !== null && (match[1]?.length ?? 99) <= level;
  });
  return end === -1 ? rest : rest.slice(0, end);
}

function section(markdown: string, heading: string): string {
  return part(markdown, "##", heading).join("\n");
}

/** The value a `const NAME = <number>;` line of the script holds. */
function scriptValue(name: string): string {
  const match = new RegExp(`^const ${name} = ([\\d.]+);$`, "m").exec(read(SCRIPT_FILE));
  expect(match, `the script has no const ${name}`).not.toBeNull();
  return match?.[1] ?? "";
}

interface SizeRow {
  raw: number;
  gzip: { baseline: number; budget: number };
  brotli: { baseline: number; budget: number };
}

/** A `{ baseline, budget }` pair whose two fields are numbers, else undefined. */
function readSizePair(value: unknown): SizeRow["gzip"] | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (!("baseline" in value) || !("budget" in value)) return undefined;
  const { baseline, budget } = value;
  if (typeof baseline !== "number" || typeof budget !== "number") return undefined;
  return { baseline, budget };
}

/** A variant row with a numeric `raw` and numeric gzip and brotli pairs, else undefined. */
function readSizeRow(value: unknown): SizeRow | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (!("raw" in value) || !("gzip" in value) || !("brotli" in value)) return undefined;
  const { raw } = value;
  const gzip = readSizePair(value.gzip);
  const brotli = readSizePair(value.brotli);
  if (typeof raw !== "number" || gzip === undefined || brotli === undefined) return undefined;
  return { raw, gzip, brotli };
}

/** Rows of `variants` in wasm-size.json, read with type guards. A malformed row is skipped. */
function readSizeVariants(): Record<string, SizeRow> {
  const parsed: unknown = JSON.parse(read(SIZE_FILE));
  expect(typeof parsed === "object" && parsed !== null, "wasm-size.json is not an object").toBe(
    true,
  );
  const rows: Record<string, SizeRow> = {};
  if (typeof parsed !== "object" || parsed === null || !("variants" in parsed)) return rows;
  const { variants } = parsed;
  if (typeof variants !== "object" || variants === null) return rows;
  for (const [name, value] of Object.entries(variants)) {
    const row = readSizeRow(value);
    if (row !== undefined) rows[name] = row;
  }
  return rows;
}

/** The values of the base commit, before the physics3d re-record. */
const SIZE_BEFORE: Record<string, readonly number[]> = {
  light: [94713, 40402, 42450, 33646, 35694],
  physics2d: [994611, 427612, 448993, 339179, 356138],
  physics3d: [1317219, 568084, 596489, 439634, 461616],
  "light-factory": [62693, 12188, 14236, 10490, 12538],
  "physics2d-factory": [95267, 16834, 18882, 13636, 15684],
  "physics3d-factory": [176783, 26151, 28199, 20765, 22813],
  "physics3d-bvh": [1575381, 673104, 706760, 516185, 541995],
  "physics3d-fracture": [23084, 11255, 13303, 9803, 11851],
};

/** raw, gzip baseline, gzip budget, brotli baseline, brotli budget. */
function flat(row: SizeRow | undefined): readonly (number | undefined)[] {
  return [row?.raw, row?.gzip.baseline, row?.gzip.budget, row?.brotli.baseline, row?.brotli.budget];
}

/** Same rule as `budgetFor` of scripts/check-wasm-size.mjs, with the tolerance of wasm-size.json. */
function budgetOf(baseline: number): number {
  return baseline + Math.max(Math.ceil(baseline * 0.05), 2048);
}

describe("ADR 0003 wasm build profile", () => {
  it("ADR 0003 Context names each rule constant with the value the script holds", () => {
    const context = section(readAdr(), "Context");
    for (const axis of AXES) {
      expect(context, `Context does not name the axis ${axis}`).toMatch(
        new RegExp(`(^|[^\\w])${axis}([^\\w]|$)`),
      );
    }
    for (const name of RULE_CONSTANTS) {
      const line = context.split("\n").find((entry) => entry.includes(`\`${name}\``));
      expect(line, `Context does not name ${name}`).toBeDefined();
      expect(line, `${name} is not written with the script value`).toContain(
        `\`${name}\` = ${scriptValue(name)}`,
      );
    }
  });

  it("ADR 0003 Context names the two defects, the repro job and the machine limit", () => {
    const context = section(readAdr(), "Context");
    for (const token of [
      "#1188",
      "#1190",
      "`wasm-repro`",
      "#1186",
      "macOS arm64",
      "not the CI runner",
      "wasm-opt 133",
      "`read_pin wasmOpt`",
      "`scripts/build-wasm.sh`",
    ]) {
      expect(context, `Context does not hold ${token}`).toContain(token);
    }
  });

  it("ADR 0003 Measurements holds the three tables and the source link", () => {
    const adr = readAdr();
    const measurements = section(adr, "Measurements");
    expect(measurements).toContain(SOURCE_LINK);
    for (const { variant, rows, pinned } of TABLES) {
      const table = part(adr, "###", variant).filter((line) => line.trim().startsWith("|"));
      expect(table.length - 2, `${variant} data rows`).toBe(rows);
      expect(
        table.some((line) => line.includes(pinned)),
        `${variant} does not hold the cell ${pinned}`,
      ).toBe(true);
    }
  });

  it("ADR 0003 is Accepted and its Decision section holds the three decisions", () => {
    const adr = readAdr();
    const status = section(adr, "Status");
    expect(status).toMatch(/^Accepted\. 2026-12-14\./m);
    expect(status).not.toContain("Proposed");
    expect(adr, "the maintainer questions are still open").not.toContain(
      "## Open for the maintainer",
    );
    expect(section(adr, "Recommendation")).not.toContain("not a decision");
    const decision = section(adr, "Decision");
    const items = decision.split("\n").filter((line) => line.startsWith("- "));
    expect(items).toHaveLength(3);
    expect(items[0]).toContain("physics2d");
    expect(items[0]).toContain("physics3d");
    expect(items[0]).toContain("P1:S1");
    expect(items[1]).toContain("Chrome 91");
    expect(items[1]).toContain("Firefox 89");
    expect(items[1]).toContain("Safari 16.4");
    expect(items[2]).toContain("light");
    expect(items[2]).toContain("P1:S0");
  });

  it("ADR 0003 explains why light keeps P1:S0 with the run-3 and run-4 numbers", () => {
    const decision = section(readAdr(), "Decision");
    for (const token of ["P3:S0", "run-3", "run-4", "7.49", "34.93", "23.83", "288.04", "5 %"]) {
      expect(decision, `Decision does not hold ${token}`).toContain(token);
    }
  });

  it("ADR 0003 Decision records the simd128 physics3d change", () => {
    const decision = section(readAdr(), "Decision");
    for (const token of [
      "simd128",
      "physics3d",
      "bit for bit",
      "replays",
      "deterministic",
      "alone",
      "interleaved",
      "shared",
      "auto",
      "isolated",
      "1648044585",
    ]) {
      expect(decision, `Decision does not hold ${token}`).toContain(token);
    }
  });

  it("wasm-size.json physics3d holds the baselines measured on CI with the budgets of the rule", () => {
    const row = readSizeVariants()["physics3d"];
    expect(flat(row)).toEqual([1299348, 558545, budgetOf(558545), 434123, budgetOf(434123)]);
    expect(budgetOf(558545)).toBe(586473);
    expect(budgetOf(434123)).toBe(455830);
  });

  it("wasm-size.json keeps every other variant and lowers every physics3d number", () => {
    const rows = readSizeVariants();
    expect(Object.keys(rows).sort()).toEqual(Object.keys(SIZE_BEFORE).sort());
    for (const [name, before] of Object.entries(SIZE_BEFORE)) {
      const now = flat(rows[name]);
      if (name !== "physics3d") {
        expect(now, `${name} changed`).toEqual(before);
        continue;
      }
      now.forEach((value, index) => {
        expect(value, `physics3d number ${index} is not lowered`).toBeLessThan(before[index] ?? 0);
      });
    }
  });

  it("ADR 0003 Decision cites the CI run and job of the size measure", () => {
    const decision = section(readAdr(), "Decision");
    expect(decision).toContain(SIZE_JOB);
    expect(decision).not.toContain("re-recorded by the PR that follows");
  });

  it("ADR 0003 Decision records the physics3d baselines and the physics2d result", () => {
    const decision = section(readAdr(), "Decision");
    for (const token of ["558545", "434123", "physics2d", "+0.2 %", "within budget", "kept"]) {
      expect(decision, `Decision does not hold ${token}`).toContain(token);
    }
  });

  it("internals README lists ADR 0003 and the link resolves", () => {
    expect(existsSync(path.join(repoRoot, ADR_FILE)), `${ADR_FILE} does not exist`).toBe(true);
    const readme = read(README_FILE);
    expect(readme).toContain("](./adr/0003-wasm-build-profile.md)");
    expect(existsSync(path.join(repoRoot, "internals-docs/adr/0003-wasm-build-profile.md"))).toBe(
      true,
    );
  });

  it("ADR 0003 and crate-builds.md say crates/gwen-core-wasm applies lto", () => {
    const adr = readAdr();
    const note = adr.split("\n").find((line) => /^## Note \d{4}-\d{2}-\d{2}\b/.test(line));
    expect(note, "the ADR has no dated note").toBeDefined();
    expect(section(adr, note?.slice("## ".length) ?? "")).toMatch(APPLIES_LTO);
    expect(read(CRATE_BUILDS_FILE)).toMatch(APPLIES_LTO);
    for (const file of [CRATE_BUILDS_FILE, CARGO_FILE]) {
      expect(read(file), `${file} still calls lto inert`).not.toMatch(/\binert\b/i);
    }
  });

  it("crate-builds.md says every matrix cell carries LTO and no L1 cell exists", () => {
    const matrix = section(read(CRATE_BUILDS_FILE), "Profile matrix");
    expect(matrix).toContain("Every cell carries LTO");
    expect(matrix).toContain("There is no L1 cell");
    expect(matrix).not.toContain("L1 step");
    expect(matrix).not.toContain("builds L1");
    expect(matrix.length).toBeLessThan(5000);
  });

  it("crate-builds.md cites matrix workflow lines that hold what it says", () => {
    const matrix = section(read(CRATE_BUILDS_FILE), "Profile matrix");
    const workflow = read(WORKFLOW_FILE).split("\n");
    const cites = [...matrix.matchAll(/wasm-profile-matrix\.yml:(\d+)/g)];
    expect(cites.length, "the section cites no workflow line").toBeGreaterThan(0);
    let from = 0;
    let pair: (typeof MATRIX_CITES)[number] | undefined;
    for (const cite of cites) {
      const before = matrix.slice(from, cite.index);
      let last = -1;
      for (const candidate of MATRIX_CITES) {
        const at = before.lastIndexOf(candidate[0]);
        if (at <= last) continue;
        last = at;
        pair = candidate;
      }
      expect(pair, `${cite[0]} follows no known claim`).toBeDefined();
      const line = workflow[Number(cite[1]) - 1] ?? "";
      expect(line, `${cite[0]} does not show "${pair?.[0]}"`).toContain(pair?.[1]);
      from = cite.index + cite[0].length;
    }
  });

  it("ADR 0003 note records the CI sizes of the LTO build", () => {
    const adr = readAdr();
    const heading = adr.split("\n").find((line) => /^## Note \d{4}-\d{2}-\d{2}\b/.test(line));
    expect(heading, "the ADR has no dated note").toBeDefined();
    const note = section(adr, heading?.slice("## ".length) ?? "");
    for (const token of [
      "51787008161",
      "160104233911",
      "36273 / 30613",
      "406387 / 328986",
      "517829 / 412032",
      "623496 / 491335",
    ]) {
      expect(note, `the note does not hold ${token}`).toContain(token);
    }
    expect(note).not.toContain("job of the pull request");
  });
});
