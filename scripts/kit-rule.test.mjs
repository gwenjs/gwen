import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const flat = (text) => text.replace(/\s+/g, " ");

/** The text of CONTRIBUTING.md from the line that starts `from` to the next `to`, or "". */
function part(from, to) {
  const text = read("CONTRIBUTING.md");
  const start = text.indexOf(`\n${from}`);
  if (start === -1) return "";
  const end = text.indexOf(to, start + 1);
  return flat(text.slice(start, end === -1 ? text.length : end));
}

/** Rule 7e: its paragraph, which must sit between rule 7d and the next section. */
function rule7e() {
  const text = read("CONTRIBUTING.md");
  const at = text.indexOf("\n   - e. ");
  assert.ok(at > text.indexOf("\n   - d. "), "rule 7e comes after rule 7d");
  assert.ok(at < text.indexOf("\n## Quality gate"), "rule 7e is in the rules of the plugins");
  return part("   - e. ", "\n\n");
}

test("the tools of the framework are tooling", () => {
  for (const rel of ["packages/kit/package.json", "packages/plugin-conformance/package.json"])
    assert.equal(JSON.parse(read(rel)).gwen.type, "tooling", rel);
});

test("rule 7e states the four rules of a kit", () => {
  const rule = rule7e();
  assert.match(
    rule,
    /A KIT is a package with `"gwen": \{ "type": "kit" \}`\..* imports official plugins by their public entries only\./,
  );
  assert.match(rule, /Each one is a peer\b/i);
  assert.match(rule, /each one that has a module is in `modules\(\)` of the module of the kit\./);
  assert.match(rule, /No plugin and no framework package imports a kit\./);
});

test("rule 7e states the name prefix and the tooling type", () => {
  const rule = rule7e();
  assert.match(rule, /Every shared name starts with the prefix of the kit\./);
  assert.match(rule, /@gwenjs\/kit and @gwenjs\/plugin-conformance [^.]*`"tooling"`\./);
});

test("rule 3 names 7e as the exception for kits", () => {
  assert.match(part("3. ", "\n4. "), /the only exception is rule 7, and rule 7e for kits\./);
});

test("ADR 0007 lists the role kit", () => {
  assert.match(
    flat(read("internals-docs/adr/0007-architecture-map.md")),
    /A role is one of core, plugin, bridge, contract, schema, tooling or kit\./,
  );
});

test("ADR 0008 places kits above the plugins", () => {
  const adr = flat(read("internals-docs/adr/0008-package-layering.md"));
  assert.match(adr, /A genre kit, of role `kit`, sits above the plugins/);
  assert.match(adr, /no plugin and no framework package imports one\./);
  assert.match(adr, /Genre kits live in their own repositories\./);
});
