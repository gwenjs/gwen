import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const explain = join(root, "scripts/arch-explain.mjs");

const RULE = "Name the owning unit before the first edit.";
const STOP = "stop before the edit, ask the maintainer, say what is needed and why";
const SPLIT = "Never split a file only to pass a size check.";
const CATCH_ALL = "Never create a catch-all module.";
const SPEC = "Every `## Technical spec` holds the owning unit and the expected blast radius.";
const MAP_PATH = "architecture/map.json";
const PAGE = "internals-docs/structure.md";
const POINTER = "See `## Placement` in `CLAUDE.md` before adding a file.";
const PACKAGE_LINE = "A new package is a stop. See `## Placement` in `CLAUDE.md` before the edit.";
const TRIGGERS = ["new-edge", "new-unit", "new-public-entry", "growing-oversized-file"];
const NEW_EDGE =
  "- `new-edge`: an import of a unit absent from the allow list the explain command prints for the importing path, or a relative import that leaves the unit.";
const LIFTED = "A stop is lifted for what the ticket's spec already states.";
const CHECKS = [
  "- The spec holds a placement statement.",
  "- The `Blast radius` section of the pull request matches the spec.",
  "- Each undeclared-unit warning of the contract run is read against the spec.",
  "- No stop condition was crossed without the maintainer's answer.",
  "- No file was split only to pass a size check, and no catch-all module was created.",
];

const env = { ...process.env };
delete env.NO_COLOR;
delete env.FORCE_COLOR;

/** @param {string} rel */
function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

/** @param {string} text */
function headings(text) {
  return text.split("\n").filter((line) => line.startsWith("## "));
}

/**
 * Lines from `heading` up to, and not including, the next `## ` heading.
 * @param {string} text
 * @param {string} heading
 */
function section(text, heading) {
  const lines = text.split("\n");
  const start = lines.indexOf(heading);
  if (start === -1) return "";
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith("## ")) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

/**
 * @param {string} text
 * @param {string} heading
 */
function dropSection(text, heading) {
  const lines = text.split("\n");
  const start = lines.indexOf(heading);
  if (start === -1) return text;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith("## ")) {
      end = i;
      break;
    }
  }
  return [...lines.slice(0, start), ...lines.slice(end)].join("\n");
}

/** @param {string} text */
function lastList(text) {
  const lines = text.split("\n");
  let end = lines.length - 1;
  while (end >= 0 && (lines[end] ?? "").trim() === "") end -= 1;
  if (end < 0 || !(lines[end] ?? "").startsWith("- ")) return [];
  let start = end;
  while (start > 0 && (lines[start - 1] ?? "").startsWith("- ")) start -= 1;
  return lines.slice(start, end + 1);
}

/** Whole inline-code spans. A span is the text between one pair of backticks. */
function inlineSpans(text) {
  /** @type {string[]} */
  const spans = [];
  const re = /`([^`\n]*)`/g;
  let match = re.exec(text);
  while (match !== null) {
    spans.push(match[1] ?? "");
    match = re.exec(text);
  }
  return spans;
}

/** @param {unknown} map */
function unitPaths(map) {
  /** @type {string[]} */
  const out = [];
  if (typeof map !== "object" || map === null || !("units" in map) || !Array.isArray(map.units)) {
    return out;
  }
  for (const unit of map.units) {
    if (typeof unit !== "object" || unit === null || !("path" in unit)) continue;
    if (typeof unit.path === "string" && unit.path !== "") out.push(unit.path);
  }
  return out;
}

/** @param {unknown} map */
function ruleIds(map) {
  /** @type {string[]} */
  const out = [];
  if (typeof map !== "object" || map === null || !("rules" in map) || !Array.isArray(map.rules)) {
    return out;
  }
  for (const rule of map.rules) {
    if (typeof rule !== "object" || rule === null || !("id" in rule)) continue;
    if (typeof rule.id === "string" && rule.id !== "") out.push(rule.id);
  }
  return out;
}

function mapTokens() {
  const map = JSON.parse(read("architecture/map.json"));
  return [...unitPaths(map), ...ruleIds(map)];
}

/** Spans whose whole text is a Unit.path or a Rule.id from the committed map. */
function forbiddenSpans(text) {
  const banned = new Set(mapTokens());
  return inlineSpans(text).filter((span) => banned.has(span));
}

function explainUsage() {
  const run = spawnSync(process.execPath, [explain], { encoding: "utf8", env });
  assert.equal(run.status, 2);
  return (run.stdout ?? "").trim();
}

function placement() {
  return section(read("CLAUDE.md"), "## Placement");
}

test("placement sits right after Repository structure and before Dev commands with rule and four triggers", () => {
  const text = read("CLAUDE.md");
  const heads = headings(text);
  const at = heads.indexOf("## Placement");
  assert.deepEqual(
    [heads[at - 1], heads[at], heads[at + 1]],
    ["## Repository structure", "## Placement", "## Dev commands"],
  );
  const body = section(text, "## Placement");
  assert.equal(body.includes(RULE), true);
  assert.deepEqual(
    TRIGGERS.filter((trigger) => !body.includes(trigger)),
    [],
  );
});

test("placement check fails when one trigger is removed", () => {
  const body = placement();
  assert.deepEqual(
    TRIGGERS.filter((trigger) => !body.includes(trigger)),
    [],
  );
  const mutated = body.replace("new-edge", "");
  assert.deepEqual(
    TRIGGERS.filter((trigger) => !mutated.includes(trigger)),
    ["new-edge"],
  );
});

test("new-edge is an import absent from the explain allow list or a relative import that leaves the unit", () => {
  assert.equal(placement().includes(NEW_EDGE), true);
});

test("a stop is lifted when the ticket spec already states it", () => {
  assert.equal(placement().includes(LIFTED), true);
});

test("placement check fails when the section is absent", () => {
  const text = read("CLAUDE.md");
  const heads = headings(text);
  const at = heads.indexOf("## Placement");
  assert.deepEqual(
    [heads[at - 1], heads[at], heads[at + 1]],
    ["## Repository structure", "## Placement", "## Dev commands"],
  );
  const gone = headings(dropSection(text, "## Placement"));
  assert.equal(gone.includes("## Placement"), false);
  const structure = gone.indexOf("## Repository structure");
  assert.equal(gone[structure + 1], "## Dev commands");
});

test("placement states stop action, split rule and catch-all rule", () => {
  const body = placement();
  assert.equal(body.includes(STOP), true);
  assert.equal(body.includes(SPLIT), true);
  assert.equal(body.includes(CATCH_ALL), true);
});

test("placement check fails when the split rule is removed", () => {
  const body = placement();
  assert.equal(body.includes(SPLIT), true);
  assert.equal(body.replace(SPLIT, "").includes(SPLIT), false);
});

test("placement requires owning unit and blast radius in every Technical spec", () => {
  const body = placement();
  assert.equal(body.includes(SPEC), true);
});

test("placement check fails when the Technical spec sentence is removed", () => {
  const body = placement();
  assert.equal(body.includes(SPEC), true);
  assert.equal(body.replace(SPEC, "").includes(SPEC), false);
});

test("placement points to map, structure page and explain usage", () => {
  const body = placement();
  const usage = explainUsage();
  assert.equal(body.includes(MAP_PATH), true);
  assert.equal(body.includes(PAGE), true);
  assert.equal(body.includes(usage), true);
  assert.equal(body.includes("```"), false);
  assert.deepEqual(forbiddenSpans(body), []);
});

test("placement check fails when one Unit.path is added", () => {
  const body = placement();
  const usage = explainUsage();
  assert.equal(body.includes(MAP_PATH), true);
  assert.equal(body.includes(PAGE), true);
  assert.equal(body.includes(usage), true);
  assert.deepEqual(forbiddenSpans(body), []);
  const added = unitPaths(JSON.parse(read("architecture/map.json")))[0];
  assert.equal(typeof added, "string");
  assert.deepEqual(forbiddenSpans(`${body}\n\`${added}\`\n`), [added]);
});

test("placement last list holds the five review checks", () => {
  assert.deepEqual(lastList(placement()), CHECKS);
});

test("placement check fails when the last list is removed", () => {
  const body = placement();
  assert.deepEqual(lastList(body), CHECKS);
  assert.notDeepEqual(lastList(body.replace(CHECKS.join("\n"), "")), CHECKS);
});

test("core readme points to placement and drops utils item and split example", () => {
  const readme = read("packages/core/src/README.md");
  assert.equal(readme.includes(POINTER), true);
  assert.equal(readme.includes("Utility helpers?"), false);
  assert.equal(readme.includes("scene-types.ts (100L)"), false);
});

test("contributing new package section points to the stop condition", () => {
  const body = section(read("internals-docs/contributing.md"), "## Adding a New Package");
  const pointers = body.split("\n").filter((line) => line === PACKAGE_LINE);
  assert.deepEqual(pointers, [PACKAGE_LINE]);
});
