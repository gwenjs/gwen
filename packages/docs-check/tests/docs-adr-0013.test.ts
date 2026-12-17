import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ADR_FILE = "internals-docs/adr/0013-scene-runtime.md";
const ADR_0012_FILE = "internals-docs/adr/0012-engine-facets.md";
const README_FILE = "internals-docs/README.md";

/** The `## ` headings the record must hold, one per rule. */
const SECTIONS = [
  "Four owners",
  "Gates",
  "Scope states",
  "Ownership",
  "Entry scope",
  "Flags",
  "Dependency direction",
];
const GATES = [
  "scene:preload",
  "scene:beforeLeave",
  "scene:transition:leave",
  "scene:transition:enter",
];
const STATES = ["active", "covered", "asleep", "dormant"];

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

function readAdr(): string {
  expect(existsSync(path.join(repoRoot, ADR_FILE)), `${ADR_FILE} does not exist`).toBe(true);
  return read(ADR_FILE);
}

/** Lines of the `## <heading>` section, up to the next `## ` heading. Fails when the heading is missing. */
function section(markdown: string, heading: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex(
    (line) => line.trim().toLowerCase() === `## ${heading}`.toLowerCase(),
  );
  expect(start, `the ADR has no "## ${heading}" section`).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

describe("ADR 0013 scene runtime rules", () => {
  it("ADR 0013 has one section per rule", () => {
    const adr = readAdr();
    const headings = adr
      .split("\n")
      .filter((line) => line.startsWith("## "))
      .map((line) => line.slice(3).trim().toLowerCase());
    for (const name of SECTIONS) {
      const count = headings.filter((heading) => heading === name.toLowerCase()).length;
      expect(count, `exactly one "## ${name}" section`).toBe(1);
    }
  });

  it("ADR 0013 names exactly four gates", () => {
    const gates = section(readAdr(), "Gates");
    const names = new Set(
      [...gates.matchAll(/`((?:scene|engine):[A-Za-z:-]+|zone:status)`/g)].map((match) => match[1]),
    );
    expect([...names].sort()).toEqual([...GATES].sort());
    expect(gates).toContain("only notifies");
  });

  it("ADR 0013 names the four scope states", () => {
    const states = section(readAdr(), "Scope states");
    for (const state of STATES) {
      expect(states, `the state ${state} has no description`).toMatch(
        new RegExp(`^- \`${state}\`: \\S`, "m"),
      );
    }
    const item = (state: string): string =>
      states.split("\n").find((line) => line.startsWith(`- \`${state}\`:`)) ?? "";
    expect(item("active")).toMatch(/handlers run/);
    expect(item("covered")).toMatch(/update phases are skipped/);
    expect(item("covered")).toMatch(/render and events still run/i);
    expect(item("asleep")).toMatch(/no handler runs/i);
    expect(item("dormant")).toMatch(/no handler runs/i);
  });

  it("ADR 0013 states the flag rule with both error codes", () => {
    const flags = section(readAdr(), "Flags");
    expect(flags).toContain("doubt turns a flag on");
    expect(flags).toMatch(/file and line/);
    expect(flags).toMatch(/`false`[^\n]*`VITE:FEATURE_OFF`/);
    expect(flags).toMatch(/`CORE:FEATURE_DISABLED`[^\n]*dev and prod/);
    expect(flags).toMatch(/undefined flag reads as on/);
  });

  it("ADR 0012 names the time member and its freezing test", () => {
    const adr = read(ADR_0012_FILE);
    expect(adr).toMatch(/`time`[^\n]*#1248/);
    expect(adr).toContain("packages/core/tests/types/engine-facets.test-d.ts");
  });

  it("README links ADR 0013", () => {
    expect(read(README_FILE)).toContain("](./adr/0013-scene-runtime.md)");
  });
});
