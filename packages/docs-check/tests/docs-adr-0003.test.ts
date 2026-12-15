import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ADR_FILE = "internals-docs/adr/0003-wasm-build-profile.md";
const README_FILE = "internals-docs/README.md";
const SCRIPT_FILE = "scripts/wasm-profile-table.mjs";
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

  it("internals README lists ADR 0003 and the link resolves", () => {
    expect(existsSync(path.join(repoRoot, ADR_FILE)), `${ADR_FILE} does not exist`).toBe(true);
    const readme = read(README_FILE);
    expect(readme).toContain("](./adr/0003-wasm-build-profile.md)");
    expect(existsSync(path.join(repoRoot, "internals-docs/adr/0003-wasm-build-profile.md"))).toBe(
      true,
    );
  });
});
