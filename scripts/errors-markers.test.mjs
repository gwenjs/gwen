import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { generate } from "./errors-table.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scratch = process.env.TMPDIR ?? tmpdir();
const WRITE = "node scripts/errors-table.mjs --write";
const PAGES = ["docs/api/errors.md", "docs/fr/api/errors.md"];
const SECTIONS = [
  ["CORE", "core"],
  ["KIT", "kit"],
  ["APP", "app"],
  ["VITE", "vite"],
  ["MATH", "math"],
  ["PHYSICS", "physics-core"],
  ["PHYSICS2D", "physics2d"],
  ["PHYSICS3D", "physics3d"],
  ["RENDERER", "renderer-core"],
  ["CAMERA", "camera-core"],
  ["CONFORMANCE", "plugin-conformance"],
];
const roots = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop(), { recursive: true, force: true });
});

function startLine(prefix) {
  return `<!-- errors-table:start ${prefix} | ${WRITE} -->`;
}
function endLine(prefix) {
  return `<!-- errors-table:end ${prefix} -->`;
}
function pageText(rel) {
  return readFileSync(path.join(repo, rel), "utf8");
}
function sectionEnd(lines, heading) {
  const start = lines.indexOf(heading);
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].startsWith("## ")) return index;
  }
  return lines.length;
}

test("each section of both pages holds one region pair", () => {
  for (const rel of PAGES) {
    const lines = pageText(rel).split("\n");
    let previous = -1;
    for (const [prefix, dir] of SECTIONS) {
      const heading = `## @gwenjs/${dir}`;
      const from = lines.indexOf(heading);
      const to = sectionEnd(lines, heading);
      const starts = [];
      const ends = [];
      for (let index = from + 1; index < to; index += 1) {
        if (lines[index] === startLine(prefix)) starts.push(index);
        else if (lines[index] === endLine(prefix)) ends.push(index);
      }
      assert.equal(starts.length, 1, `${rel} ${prefix} start`);
      assert.equal(ends.length, 1, `${rel} ${prefix} end`);
      assert.equal(starts[0] < ends[0], true, `${rel} ${prefix} order`);
      assert.equal(starts[0] > previous, true, `${rel} ${prefix} page order`);
      previous = starts[0];
    }
    const markers = lines.filter((line) => line.includes("errors-table:"));
    assert.equal(markers.length, 24, `${rel} marker lines`);
  }
});

test("region pairs hug the entries of their section", () => {
  for (const rel of PAGES) {
    const text = pageText(rel);
    const lines = text.split("\n");
    for (const [prefix, dir] of SECTIONS) {
      const open = lines.indexOf(startLine(prefix));
      const close = lines.indexOf(endLine(prefix));
      assert.equal(lines[open - 2], `## @gwenjs/${dir}`, `${rel} ${prefix} heading`);
      assert.equal(lines[open - 1], "", `${rel} ${prefix} blank before start`);
      const entry = lines[open + 1];
      const head = entry.startsWith(`### ${prefix}:`);
      const bullet = entry.startsWith(`- \`${prefix}:`);
      assert.equal(head || bullet, true, `${rel} ${prefix} entry`);
      if (prefix === "CONFORMANCE") {
        assert.equal(text.endsWith(`${endLine(prefix)}\n`), true, `${rel} final newline`);
        assert.equal(text.endsWith("\n\n"), false, `${rel} no blank line added`);
        assert.equal(lines[close - 1] === "", false, `${rel} blank before end`);
      } else if (prefix === "KIT") {
        assert.equal(lines[close + 1], "", `${rel} ${prefix} blank after end`);
        assert.equal(lines[close + 2], startLine("SCHEMA"), `${rel} SCHEMA start after KIT`);
      } else {
        assert.equal(lines[close + 1], "", `${rel} ${prefix} blank after end`);
        assert.equal(lines[close + 2].startsWith("## "), true, `${rel} ${prefix} next heading`);
      }
    }
    // SCHEMA has no section: its empty pair sits right after the KIT region.
    const open = lines.indexOf(startLine("SCHEMA"));
    assert.equal(lines.includes("## @gwenjs/schema"), false, `${rel} no SCHEMA section`);
    assert.equal(lines[open + 1], endLine("SCHEMA"), `${rel} SCHEMA region empty`);
    assert.equal(lines[open + 2], "", `${rel} SCHEMA blank after end`);
    assert.equal(lines[open + 3], "## @gwenjs/app", `${rel} SCHEMA next heading`);
  }
});

function outside(text, prefix) {
  const open = startLine(prefix);
  const close = endLine(prefix);
  const at = text.indexOf(`${open}\n`);
  const end = text.indexOf(`\n${close}`);
  return `${text.slice(0, at + open.length)}${text.slice(end + 1)}`;
}
function inside(text, prefix) {
  const open = startLine(prefix);
  const at = text.indexOf(`${open}\n`);
  const end = text.indexOf(`\n${endLine(prefix)}`);
  return text.slice(at + open.length + 1, end);
}

test("generate check passes on the real pages and write then check changes one region", () => {
  assert.deepEqual(generate({ mode: "check", root: repo }), { pass: true, findings: [] });
  const root = mkdtempSync(path.join(scratch, "errors-markers-"));
  roots.push(root);
  const before = new Map();
  for (const rel of PAGES) {
    const text = pageText(rel);
    const file = path.join(root, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    before.set(rel, text);
  }
  const folder = path.join(root, "packages", "core");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, "errors.table.json"),
    `${JSON.stringify({
      prefix: "CORE",
      const: "CoreCodes",
      codes: [
        {
          name: "ONLY",
          kind: "listed",
          en: { cause: "c.", fix: "f." },
          fr: { cause: "c fr.", fix: "f fr." },
        },
      ],
    })}\n`,
  );
  assert.deepEqual(generate({ mode: "write", root, package: "core" }), {
    pass: true,
    findings: [],
  });
  assert.deepEqual(generate({ mode: "check", root, package: "core" }), {
    pass: true,
    findings: [],
  });
  for (const rel of PAGES) {
    const after = readFileSync(path.join(root, rel), "utf8");
    assert.equal(outside(after, "CORE"), outside(before.get(rel), "CORE"), `${rel} other regions`);
    assert.equal(inside(after, "CORE") === inside(before.get(rel), "CORE"), false, `${rel} region`);
  }
});

test("every heading of a region has a blank line or the region start above it", () => {
  const problems = [];
  for (const rel of PAGES) {
    const lines = pageText(rel).split("\n");
    for (const [prefix] of SECTIONS) {
      const open = lines.indexOf(startLine(prefix));
      const close = lines.indexOf(endLine(prefix));
      for (let index = open + 1; index < close; index += 1) {
        const above = lines[index - 1];
        if (lines[index].startsWith("### ") && above !== "" && above !== startLine(prefix)) {
          problems.push(`${rel}:${index + 1} heading has no blank line above it`);
        }
        if (lines[index] === "" && above === "") {
          problems.push(`${rel}:${index + 1} two blank lines follow each other`);
        }
      }
    }
  }
  assert.deepEqual(problems, []);
});
