import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ADR_FILE = "internals-docs/adr/0011-separate-crates-trial.md";
const README_FILE = "internals-docs/README.md";

const COLUMNS = ["metric", "subject", "command", "before", "after", "unit", "source"];
const METRICS = ["build-time", "test-time", "binary-size", "physics-step"];
/** The caveats of the trial, in the order the ADR gives them. Each bullet opens with its bold name. */
const CAVEATS = [
  "manual workflows refused",
  "wall time unusable",
  "CI test step not like for like",
  "local test commands differ",
];
const COST_COUNT = 12;

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

function readAdr(): string {
  expect(existsSync(path.join(repoRoot, ADR_FILE)), `${ADR_FILE} does not exist`).toBe(true);
  return read(ADR_FILE);
}

/** Lines of the `## <heading>` section, up to the next `## ` heading. Fails when the heading is missing. */
function section(markdown: string, heading: string): string[] {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  expect(start, `the ADR has no "## ${heading}" section`).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return end === -1 ? rest : rest.slice(0, end);
}

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

describe("ADR 0011 separate crates trial", () => {
  it("ADR 0011 holds one Recommendation that says no-go", () => {
    const adr = readAdr();
    const headings = adr.split("\n").filter((line) => /^##\s+Recommendation\s*$/.test(line));
    expect(headings, "exactly one Recommendation heading").toHaveLength(1);
    expect(section(adr, "Recommendation").join("\n")).toMatch(/\bno-go\b/);
  });

  it("ADR 0011 Status is Accepted no-go and closes 842", () => {
    const status = section(readAdr(), "Status").join("\n");
    expect(status).toContain("Accepted (no-go). 2026-12-10. Owner: Jonathan Moutier.");
    expect(status, "the ADR is still proposed").not.toContain("Proposed");
    expect(status, "the ADR still says the maintainer has not decided").not.toContain(
      "has not decided",
    );
    expect(status, "the ADR still says it does not close the issue").not.toContain(
      "does not close it",
    );
    expect(status).toContain("closes #842");
  });

  it("ADR 0011 Decision is no-go and names feature 761 and tickets 843 to 850 as not planned", () => {
    const decision = section(readAdr(), "Decision");
    const text = decision.join("\n");
    expect(decision, "the exact no-go line").toContain(
      "no-go. Decided by the maintainer on 2026-12-10.",
    );
    expect(text, "the placeholder is still there").not.toContain(
      "The maintainer writes go or no-go here.",
    );
    expect(text).toContain("#761");
    expect(text).toContain("#843-#850");
    expect(text).toContain("not planned");
    expect(text).toContain("closed by the maintainer");
  });

  it("ADR 0011 Status says the trial branches were deleted and names branch, head and base", () => {
    const adr = readAdr();
    expect(section(adr, "Status").join("\n")).toContain(
      "The trial branches were deleted after the decision.",
    );
    for (const ref of ["trial/842-physics3d-crate", "4a00ac7e3", "284e9dd0d"]) {
      expect(adr, `the ADR does not name ${ref}`).toContain(ref);
    }
  });

  it("ADR 0011 table rows carry seven cells and numeric before and after", () => {
    const adr = readAdr();
    expect(adr, "a number is written out, never `identical`").not.toMatch(/identical/i);
    const rows = section(adr, "Measurements").filter((line) => line.trim().startsWith("|"));
    expect(rows.length, "header, separator and rows").toBeGreaterThan(2);
    expect(cells(rows[0] ?? "")).toEqual(COLUMNS);
    const body = rows.slice(2);
    for (const row of body) {
      const row7 = cells(row);
      expect(row7, `not seven cells: ${row}`).toHaveLength(7);
      expect(row7[3], `before is not a number: ${row}`).toMatch(/^\d+(\.\d+)?$/);
      expect(row7[4], `after is not a number: ${row}`).toMatch(/^\d+(\.\d+)?$/);
      for (const cell of row7) expect(cell, `empty cell: ${row}`).not.toBe("");
    }
    const metrics = new Set(body.map((row) => cells(row)[0]));
    for (const metric of METRICS) {
      expect(metrics.has(metric), `no row for ${metric}`).toBe(true);
    }
  });

  it("ADR 0011 lists twelve costs and its caveats", () => {
    const adr = readAdr();
    const costs = section(adr, "Costs").filter((line) => /^\d+\.\s/.test(line));
    expect(costs.map((line) => Number.parseInt(line, 10))).toEqual(
      Array.from({ length: COST_COUNT }, (_, index) => index + 1),
    );
    const caveats = section(adr, "Caveats")
      .filter((line) => line.startsWith("- "))
      .map((line) => /^- \*\*(.+?)\.\*\*/.exec(line)?.[1] ?? line);
    expect(caveats).toEqual(CAVEATS);
  });

  it("README Quick Links points at ADR 0011", () => {
    const links = section(read(README_FILE), "Quick Links").join("\n");
    expect(links).toContain("](./adr/0011-separate-crates-trial.md)");
  });
});
