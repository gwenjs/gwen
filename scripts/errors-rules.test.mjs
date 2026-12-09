import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repo, "scripts/errors-table.mjs");
const scratch = process.env.TMPDIR ?? tmpdir();
const WRITE = "node scripts/errors-table.mjs --write";
const PAGES = ["docs/api/errors.md", "docs/fr/api/errors.md"];
function entry(name, extra = {}) {
  return {
    name,
    kind: "error",
    en: { cause: "Cause en.", fix: "Fix en." },
    fr: { cause: "Cause fr.", fix: "Fix fr." },
    ...extra,
  };
}
function listed(name, en, fr) {
  return { name, kind: "listed", constant: false, en, fr };
}
function table(prefix, codes) {
  return { prefix, const: `${prefix}Codes`, codes };
}
function run(root, mode) {
  return spawnSync(process.execPath, [script, mode, "--root", root], {
    cwd: repo,
    encoding: "utf8",
  });
}
function tableFile(root, dir) {
  return path.join(root, "packages", dir, "errors.table.json");
}
function put(root, rel, text) {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}
function fixture(tables) {
  const root = mkdtempSync(path.join(scratch, "errors-rules-"));
  const sections = [];
  for (const [dir, body] of Object.entries(tables)) {
    put(root, `packages/${dir}/errors.table.json`, `${JSON.stringify(body)}\n`);
    const open = `<!-- errors-table:start ${body.prefix} | ${WRITE} -->`;
    sections.push(`## @gwenjs/${dir}\n\n${open}\n<!-- errors-table:end ${body.prefix} -->\n`);
  }
  for (const rel of PAGES) put(root, rel, `${sections.join("\n")}\n`);
  assert.equal(run(root, "--write").status, 0);
  return root;
}
function withFixture(tables, fn) {
  const root = fixture(tables);
  try {
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
function found(root) {
  const result = run(root, "--check");
  const body = JSON.parse(result.stdout.trim());
  return {
    status: result.status,
    pass: body.pass,
    hits: body.findings.map((f) => [f.rule, f.subject]),
  };
}
function replaceIn(root, rel, from, to) {
  const file = path.join(root, rel);
  const text = readFileSync(file, "utf8");
  assert.ok(text.includes(from));
  writeFileSync(file, text.replace(from, to));
}
test("duplicate: same table and two tables fail, code named", () => {
  withFixture(
    { a: table("CORE", [entry("X"), entry("Y")]), b: table("KIT", [entry("Z")]) },
    (root) => {
      assert.deepEqual(found(root), { status: 0, pass: true, hits: [] });
      writeFileSync(
        tableFile(root, "a"),
        JSON.stringify(table("CORE", [entry("X"), entry("Y"), entry("X")])),
      );
      assert.deepEqual(found(root), { status: 1, pass: false, hits: [["duplicate", "CORE:X"]] });
      writeFileSync(tableFile(root, "a"), JSON.stringify(table("CORE", [entry("X"), entry("Y")])));
      writeFileSync(tableFile(root, "b"), JSON.stringify(table("CORE", [entry("Y")])));
      assert.deepEqual(found(root), { status: 1, pass: false, hits: [["duplicate", "CORE:Y"]] });
    },
  );
});
test("language: page without a package heading fails, both pages", () => {
  withFixture({ core: table("CORE", [entry("X")]) }, (root) => {
    replaceIn(root, "docs/fr/api/errors.md", "## @gwenjs/core\n", "");
    assert.deepEqual(found(root), {
      status: 1,
      pass: false,
      hits: [["language", "docs/fr/api/errors.md:CORE"]],
    });
  });
  withFixture({ core: table("CORE", [entry("X")]) }, (root) => {
    replaceIn(root, "docs/api/errors.md", "## @gwenjs/core\n", "");
    assert.deepEqual(found(root), {
      status: 1,
      pass: false,
      hits: [["language", "docs/api/errors.md:CORE"]],
    });
  });
});
test("language: second package heading removed under a neighbour heading fails, both pages", () => {
  for (const rel of PAGES) {
    withFixture({ a: table("CORE", [entry("X")]), b: table("KIT", [entry("Y")]) }, (root) => {
      replaceIn(root, rel, "## @gwenjs/b\n", "");
      assert.deepEqual(found(root), {
        status: 1,
        pass: false,
        hits: [["language", `${rel}:KIT`]],
      });
    });
  }
});
test("language: note and listed cause in one language only fail both ways", () => {
  const cases = [
    [entry("N", { en: { cause: "C.", fix: "F.", note: "Note." } }), "CORE:N"],
    [entry("N", { fr: { cause: "C.", fix: "F.", note: "Note." } }), "CORE:N"],
    [listed("L", { cause: "Cause en." }, { note: "Texte." }), "CORE:L"],
    [listed("L", { note: "Text." }, { cause: "Cause fr." }), "CORE:L"],
  ];
  for (const [bad, subject] of cases) {
    withFixture({ core: table("CORE", [entry("X"), bad]) }, (root) => {
      assert.deepEqual(found(root), { status: 1, pass: false, hits: [["language", subject]] });
    });
  }
});
test("pages: code anchor outside the regions in one page only fails both ways", () => {
  for (const [planted, other] of [PAGES, [...PAGES].reverse()]) {
    withFixture({ core: table("CORE", [entry("X")]) }, (root) => {
      appendFileSync(path.join(root, planted), "\n### `CORE:HAND` {#core-hand}\n\nText.\n");
      assert.deepEqual(found(root), { status: 1, pass: false, hits: [["pages", "core-hand"]] });
      appendFileSync(path.join(root, other), "\n### `CORE:HAND` {#core-hand}\n\nText.\n");
      assert.deepEqual(found(root), { status: 0, pass: true, hits: [] });
    });
  }
});
test("anchor: link to an unknown anchor fails, anchor named", () => {
  withFixture({ core: table("CORE", [entry("X")]) }, (root) => {
    put(
      root,
      "docs/api/a.md",
      [
        "[ok](/api/errors#core-x)",
        "[bad](/api/errors#core-gone)",
        "[rel](./errors.md#core-gone-rel)",
        "[fr](/fr/api/errors#core-gone-fr)",
        "[site](https://gwenjs.github.io/renderer-three/api/errors#whatever)",
        "",
      ].join("\n"),
    );
    assert.deepEqual(found(root), {
      status: 1,
      pass: false,
      hits: [
        ["anchor", "core-gone"],
        ["anchor", "core-gone-fr"],
        ["anchor", "core-gone-rel"],
      ],
    });
  });
});
test("anchor: heading slug passes and the other language is not mixed in", () => {
  withFixture({ core: table("CORE", [entry("X")]) }, (root) => {
    appendFileSync(path.join(root, PAGES[0]), "\n## Namespaces\n");
    appendFileSync(path.join(root, PAGES[1]), "\n## Espaces de noms\n");
    put(root, "docs/api/a.md", "[a](./errors.md#namespaces)\n");
    put(root, "docs/fr/api/c.md", "[c](./errors.md#espaces-de-noms)\n");
    assert.deepEqual(found(root), { status: 0, pass: true, hits: [] });
    put(root, "docs/api/b.md", "[b](./errors.md#espaces-de-noms)\n");
    assert.deepEqual(found(root), {
      status: 1,
      pass: false,
      hits: [["anchor", "espaces-de-noms"]],
    });
  });
});
test("boundaries: no table passes, then two entries with one code fail", () => {
  const empty = mkdtempSync(path.join(scratch, "errors-rules-empty-"));
  try {
    put(empty, "docs/api/a.md", "[bad](/api/errors#nothing)\n");
    const result = run(empty, "--check");
    assert.equal(result.stdout.trim(), '{"pass":true,"findings":[]}');
    assert.equal(result.status, 0);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
  withFixture({ core: table("CORE", [entry("X")]) }, (root) => {
    assert.deepEqual(found(root), { status: 0, pass: true, hits: [] });
    writeFileSync(tableFile(root, "core"), JSON.stringify(table("CORE", [entry("X"), entry("X")])));
    assert.deepEqual(found(root), { status: 1, pass: false, hits: [["duplicate", "CORE:X"]] });
  });
});
test("prefixes: framework from tables, plugin from the namespace table", async () => {
  const { prefixesOf } = await import("./errors-rules.mjs");
  withFixture({ kit: table("KIT", [entry("X")]), core: table("CORE", [entry("Y")]) }, (root) => {
    const rows = ["CORE", "KIT", "ZED", "ALPHA"].map((p) => `| \`${p}\` | \`@gwenjs/x\` |`);
    appendFileSync(
      path.join(root, PAGES[0]),
      `\n## Namespaces\n\n| Prefix | Owner |\n| --- | --- |\n${rows.join("\n")}\n`,
    );
    assert.deepEqual(prefixesOf(root), { framework: ["CORE", "KIT"], plugin: ["ALPHA", "ZED"] });
  });
  const real = prefixesOf(repo);
  const fromTables = readdirSync(path.join(repo, "packages"))
    .flatMap((name) => {
      const file = path.join(repo, "packages", name, "errors.table.json");
      return existsSync(file) ? [JSON.parse(readFileSync(file, "utf8")).prefix] : [];
    })
    .sort();
  assert.deepEqual(real.framework, fromTables);
  const page = readFileSync(path.join(repo, PAGES[0]), "utf8");
  const namespaces = page.split(/^## /m).find((part) => part.startsWith("Namespaces\n")) ?? "";
  const rows = [...namespaces.matchAll(/^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|/gm)].map((hit) => hit[1]);
  assert.deepEqual([...real.framework, ...real.plugin].sort(), rows.sort());
  assert.equal(
    real.plugin.some((prefix) => real.framework.includes(prefix)),
    false,
  );
});
