import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/arch-map.mjs");
const PAGE = "internals-docs/structure.md";
const CITE =
  /[\w./-]+\.(?:rs|tsx?|mts|cjs|mjs|js|jsonc?|wgsl|css|html|py|toml|md|sh|ya?ml|vue)(?::\d+|#L\d+)/;
const env = { ...process.env };
delete env.NO_COLOR;
delete env.FORCE_COLOR;
const DIFFERS =
  /internals-docs\/structure\.md differs from the render; run node scripts\/arch-map\.mjs --write/;
const MISSING = /internals-docs\/structure\.md is missing; run node scripts\/arch-map\.mjs --write/;

function map(units, rules) {
  const body = rules === undefined ? { units } : { units, rules };
  return `${JSON.stringify(body)}\n`;
}
function unit(id, path, role, kind = "package") {
  return { id, kind, path, role };
}
function run(cwd, args) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", env });
}
function withTree(files, fn) {
  const dir = join(tmpdir(), `arch-map-${process.pid}-${Math.random().toString(16).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const listed = {
  "architecture/map.json": map(
    [unit("@gwenjs/app", "packages/app", "tooling")],
    [edge("app", "@gwenjs/app", [])],
  ),
  "packages/app/package.json": "{}\n",
  "Cargo.toml": "[workspace]\nmembers = []\n",
  "internals-docs/adr/0008-package-layering.md": "layering\n",
};

test("a package covered twice is an error naming it", () => {
  withTree(
    {
      "architecture/map.json": map(
        [
          unit("same", "packages/a", "core"),
          unit("same", "packages/b", "core"),
          unit("one", "packages/c", "core"),
          unit("two", "packages/c", "plugin"),
        ],
        [edge("same", "same", []), edge("one", "one", []), edge("two", "two", [])],
      ),
      "internals-docs/adr/0008-package-layering.md": "layering\n",
      "packages/a/package.json": "{}\n",
      "packages/b/package.json": "{}\n",
      "packages/c/package.json": "{}\n",
    },
    (dir) => {
      const result = run(dir, ["--check"]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /duplicate unit id same/);
      assert.match(result.stderr, /packages\/c is covered by more than one unit: one, two/);
    },
  );
});

test("zero units and an empty listing give no error", () => {
  withTree({ "architecture/map.json": map([]) }, (dir) => {
    assert.equal(run(dir, ["--write"]).status, 0);
    const checked = run(dir, ["--check"]);
    assert.equal(checked.status, 0, checked.stderr);
    assert.equal(checked.stderr, "");
  });
});

test("a package or crate missing from the map is an error naming it", () => {
  withTree(
    {
      "architecture/map.json": map([]),
      "packages/app/package.json": "{}\n",
      "Cargo.toml": '[workspace]\nmembers = ["crates/gwen-core"]\n',
      "crates/gwen-core/src/lib.rs": "\n",
    },
    (dir) => {
      const result = run(dir, ["--check"]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /unlisted package: packages\/app/);
      assert.match(result.stderr, /unlisted crate: crates\/gwen-core/);
    },
  );
});

test("an empty map reports every listed unit", () => {
  withTree(
    {
      "architecture/map.json": map([]),
      "packages/a/package.json": "{}\n",
      "packages/b/package.json": "{}\n",
      "Cargo.toml": '[workspace]\nmembers = ["crates/z", "crates/a"]\n',
      "crates/a/src/lib.rs": "\n",
      "crates/z/src/lib.rs": "\n",
    },
    (dir) => {
      assert.deepEqual(run(dir, ["--check"]).stderr.trim().split("\n"), [
        "unlisted package: packages/a",
        "unlisted package: packages/b",
        "unlisted crate: crates/a",
        "unlisted crate: crates/z",
      ]);
    },
  );
});

test("a unit on a missing or empty path is an error naming it", () => {
  withTree(
    {
      "architecture/map.json": map(
        [unit("gone", "packages/gone", "core"), unit("empty", "crates/empty", "bridge", "crate")],
        [edge("gone", "gone", [])],
      ),
      "internals-docs/adr/0008-package-layering.md": "layering\n",
    },
    (dir) => {
      mkdirSync(join(dir, "crates/empty"), { recursive: true });
      const result = run(dir, ["--check"]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /unit gone: path packages\/gone contains no file/);
      assert.match(result.stderr, /unit empty: path crates\/empty contains no file/);
    },
  );
});

test("check exits 1 after one changed character and names file and command", () => {
  withTree(listed, (dir) => {
    assert.equal(run(dir, ["--write"]).status, 0);
    const page = join(dir, PAGE);
    const text = readFileSync(page, "utf8");
    const at = text.indexOf("tooling");
    assert.notEqual(at, -1);
    writeFileSync(page, `${text.slice(0, at)}X${text.slice(at + 1)}`);
    const checked = run(dir, ["--check"]);
    assert.equal(checked.status, 1);
    assert.match(checked.stderr, DIFFERS);
  });
});

test("check exits 1 when the page file is missing", () => {
  withTree(listed, (dir) => {
    const checked = run(dir, ["--check"]);
    assert.equal(checked.status, 1);
    assert.match(checked.stderr, MISSING);
  });
});

test("the committed page passes check and a second render is identical", () => {
  const page = join(root, PAGE);
  const before = existsSync(page) ? readFileSync(page) : null;
  try {
    assert.equal(run(root, ["--check"]).status, 0);
    const first = readFileSync(page);
    assert.equal(run(root, ["--write"]).status, 0);
    assert.equal(readFileSync(page).equals(first), true);
  } finally {
    if (before === null && existsSync(page)) rmSync(page);
    else if (before !== null) writeFileSync(page, before);
  }
});

test("the real repository page matches the map", () => {
  const checked = run(root, ["--check"]);
  assert.equal(checked.status, 0, checked.stderr);
});

test("the four structure descriptions are pointers to the map", () => {
  const read = (rel) => readFileSync(join(root, rel), "utf8");
  const readme = read("README.md");
  const claude = read("CLAUDE.md");
  const architecture = read("internals-docs/architecture.md");
  const core = read("packages/core/src/README.md");
  const structure = read(PAGE);
  for (const text of [readme, claude, architecture, core, structure])
    assert.match(text, /architecture\/map\.json/);
  assert.match(readme, /### Repository Structure/);
  assert.doesNotMatch(readme, /(?<![A-Za-z])crate\//);
  assert.match(claude, /## Repository structure/);
  assert.match(claude, /allocation-free on the `\*Mut` path/);
  assert.doesNotMatch(architecture, /## Package Structure|### TypeScript Packages|### Rust Crates/);
  assert.doesNotMatch(core, /## Folder Structure/);
  assert.match(core, /setupGwen\(\)/);
  assert.equal((claude.match(CITE) ?? []).length, 0);
  assert.equal((structure.match(CITE) ?? []).length, 0);
});

test("lint runs the registered checks first and ends with both folders", () => {
  const lint = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts.lint;
  assert.equal(
    lint,
    "node scripts/repo-checks.mjs && oxlint --config oxlint.json examples/ packages/",
  );
  const marker = join(tmpdir(), `arch-map-second-${process.pid}`);
  const probe = join(tmpdir(), `arch-map-probe-${process.pid}.mjs`);
  const href = pathToFileURL(join(root, "scripts/repo-checks.mjs")).href;
  rmSync(marker, { force: true });
  writeFileSync(
    probe,
    `import { checks, runChecks } from ${JSON.stringify(href)};
if (!checks.includes("node scripts/arch-map.mjs --check")) process.exit(2);
process.env.MARKER = ${JSON.stringify(marker)};
const code = runChecks([${JSON.stringify("node -e 'process.exit(1)'")}, ${JSON.stringify("node -e \"require('node:fs').writeFileSync(process.env.MARKER,'x')\"")}], process.cwd());
if (code !== 1) process.exit(3);
`,
  );
  try {
    const result = spawnSync(process.execPath, [probe], { cwd: root, encoding: "utf8", env });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(marker), false);
  } finally {
    rmSync(probe, { force: true });
    rmSync(marker, { force: true });
  }
});

test("ADR 0007 names the map as authority and the index links it", () => {
  const names = readdirSync(join(root, "internals-docs/adr")).filter((name) =>
    name.startsWith("0007-"),
  );
  assert.equal(names.length, 1);
  const adr = readFileSync(join(root, "internals-docs/adr", names[0] ?? ""), "utf8");
  assert.match(adr, /architecture\/map\.json is the authority/);
  assert.equal((adr.match(CITE) ?? []).length, 0);
  assert.match(readFileSync(join(root, "internals-docs/README.md"), "utf8"), /adr\/0007-/);
});

function edge(id, from, allow, extra = {}) {
  return { id, kind: "edge", from, allow, record: "0008", fix: "import only an allowed unit", ...extra };
}
function rulesMap(units, rules) {
  return `${JSON.stringify({ units, rules })}\n`;
}
const ADR = "internals-docs/adr/0008-package-layering.md";
const adrFile = { [ADR]: "layering\n" };
const cargo = { "Cargo.toml": "[workspace]\nmembers = []\n" };

test("A1 map rejects unknown rule unit, missing or doubled edge rule", () => {
  withTree(
    {
      "architecture/map.json": rulesMap(
        [
          unit("@gwenjs/app", "packages/app", "tooling"),
          unit("@gwenjs/kit", "packages/kit", "tooling"),
          unit("@gwenjs/schema", "packages/schema", "schema"),
        ],
        [
          edge("bad-from", "@gwenjs/nope", ["@gwenjs/app"]),
          edge("bad-allow", "@gwenjs/app", ["@gwenjs/missing"]),
          edge("kit-a", "@gwenjs/kit", []),
          edge("kit-b", "@gwenjs/kit", []),
        ],
      ),
      "packages/app/package.json": "{}\n",
      "packages/kit/package.json": "{}\n",
      "packages/schema/package.json": "{}\n",
      ...adrFile,
      ...cargo,
    },
    (dir) => {
      const result = run(dir, ["--check"]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /rule bad-from: unknown unit @gwenjs\/nope/);
      assert.match(result.stderr, /rule bad-allow: unknown unit @gwenjs\/missing/);
      assert.match(result.stderr, /unit @gwenjs\/schema: no edge rule/);
      assert.match(result.stderr, /unit @gwenjs\/kit: 2 edge rules/);
    },
  );
});

test("A2 map rejects a record matching no file or two", () => {
  withTree(
    {
      "architecture/map.json": rulesMap(
        [unit("@gwenjs/app", "packages/app", "tooling")],
        [
          edge("no-file", "@gwenjs/app", [], { record: "9999" }),
          { id: "two-files", kind: "relative-import", record: "0001", fix: "keep the relative import inside the unit" },
        ],
      ),
      "packages/app/package.json": "{}\n",
      "internals-docs/adr/0001-a.md": "\n",
      "internals-docs/adr/0001-b.md": "\n",
      ...cargo,
    },
    (dir) => {
      const result = run(dir, ["--check"]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /rule no-file: record 9999 matches no file/);
      assert.match(result.stderr, /rule two-files: record 0001 matches two files/);
    },
  );
});

test("A3 cycle names both units, test scope not counted", () => {
  const units = [unit("@gwenjs/a", "packages/a", "core"), unit("@gwenjs/b", "packages/b", "core")];
  const tree = {
    "packages/a/package.json": "{}\n",
    "packages/b/package.json": "{}\n",
    ...adrFile,
    ...cargo,
  };
  withTree(
    {
      ...tree,
      "architecture/map.json": rulesMap(units, [
        edge("a", "@gwenjs/a", ["@gwenjs/b"]),
        edge("b", "@gwenjs/b", ["@gwenjs/a"]),
      ]),
    },
    (dir) => {
      const result = run(dir, ["--check"]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /allow cycle:/);
      assert.match(result.stderr, /@gwenjs\/a/);
      assert.match(result.stderr, /@gwenjs\/b/);
    },
  );
  withTree(
    {
      ...tree,
      "architecture/map.json": rulesMap(units, [
        edge("a", "@gwenjs/a", ["@gwenjs/b"]),
        edge("b", "@gwenjs/b", ["@gwenjs/a"], { scope: "test" }),
      ]),
    },
    (dir) => {
      assert.equal(run(dir, ["--write"]).status, 0);
      const checked = run(dir, ["--check"]);
      assert.equal(checked.status, 0, checked.stderr);
      assert.doesNotMatch(checked.stderr, /allow cycle:/);
    },
  );
});

test("A4 page renders each allow set", () => {
  withTree(
    {
      "architecture/map.json": rulesMap(
        [
          unit("@gwenjs/schema", "packages/schema", "schema"),
          unit("@gwenjs/kit", "packages/kit", "tooling"),
          unit("gwen-core", "crates/gwen-core", "core", "crate"),
        ],
        [edge("schema", "@gwenjs/schema", []), edge("kit", "@gwenjs/kit", ["@gwenjs/schema"])],
      ),
      "packages/schema/package.json": "{}\n",
      "packages/kit/package.json": "{}\n",
      "crates/gwen-core/src/lib.rs": "\n",
      ...adrFile,
      ...cargo,
    },
    (dir) => {
      assert.equal(run(dir, ["--write"]).status, 0);
      const page = readFileSync(join(dir, PAGE), "utf8");
      assert.match(page, /`@gwenjs\/kit` `packages\/kit` tooling allows `@gwenjs\/schema`/);
      assert.match(page, /`@gwenjs\/schema` `packages\/schema` schema allows$/m);
      assert.match(page, /`gwen-core` `crates\/gwen-core` core allows$/m);
    },
  );
});

test("A5 unitOfFile whole segments, none outside units", async () => {
  const mod = await import(pathToFileURL(script).href);
  const fn = typeof mod.unitOfFile === "function" ? mod.unitOfFile : () => null;
  const mapped = {
    units: [
      { id: "@gwenjs/physics3d", path: "packages/physics3d" },
      { id: "@gwenjs/physics3d-fracture", path: "packages/physics3d-fracture" },
    ],
  };
  assert.equal(fn(mapped, "packages/physics3d-fracture/x.ts"), "@gwenjs/physics3d-fracture");
  assert.equal(fn(mapped, "packages/physics3d/src/x.ts"), "@gwenjs/physics3d");
  assert.equal(fn(mapped, "packages/other/x.ts"), null);
});

test("A6 real map has the rules, ADR 0008 and its index link", () => {
  const parsed = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const rules = Array.isArray(parsed.rules) ? parsed.rules : [];
  const edges = rules.filter((rule) => rule.kind === "edge");
  const relative = rules.filter((rule) => rule.kind === "relative-import");
  assert.equal(relative.length, 1);
  for (const item of parsed.units.filter((item) => item.kind === "package")) {
    assert.equal(edges.filter((rule) => rule.from === item.id).length, 1);
  }
  const kit = edges.find((rule) => rule.from === "@gwenjs/kit");
  assert.equal((kit?.allow ?? []).includes("@gwenjs/core"), false);
  const records = { layers: "0009", size: "0010", "forbidden-name": "0012" };
  for (const rule of rules) assert.equal(rule.record, records[rule.kind] ?? "0008");
  const names = readdirSync(join(root, "internals-docs/adr")).filter((name) =>
    name.startsWith("0008-"),
  );
  assert.equal(names.length, 1);
  const adr = readFileSync(join(root, "internals-docs/adr", names[0] ?? ""), "utf8");
  assert.match(adr, /layering/);
  assert.equal((adr.match(CITE) ?? []).length, 0);
  assert.match(readFileSync(join(root, "internals-docs/README.md"), "utf8"), /adr\/0008-/);
});

test("physics2d and physics3d may import vite, vite may not import them", () => {
  const parsed = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const allow = (id) => {
    const rule = (parsed.rules ?? []).find((item) => item.kind === "edge" && item.from === id);
    return Array.isArray(rule?.allow) ? rule.allow : [];
  };
  assert.equal(allow("@gwenjs/physics2d").includes("@gwenjs/vite"), true);
  assert.equal(allow("@gwenjs/physics3d").includes("@gwenjs/vite"), true);
  assert.equal(allow("@gwenjs/vite").includes("@gwenjs/physics2d"), false);
  assert.equal(allow("@gwenjs/vite").includes("@gwenjs/physics3d"), false);
  assert.equal(allow("@gwenjs/app").includes("@gwenjs/physics2d"), false);
  assert.equal(allow("@gwenjs/app").includes("@gwenjs/physics3d"), false);
  const adr = readFileSync(join(root, "internals-docs/adr/0008-package-layering.md"), "utf8");
  assert.match(adr, /physics2d and physics3d may import vite/);
});

test("A3 map rejects a rule without fix", () => {
  withTree(
    {
      "architecture/map.json": rulesMap(
        [
          unit("@gwenjs/app", "packages/app", "tooling"),
          unit("@gwenjs/kit", "packages/kit", "tooling"),
          unit("@gwenjs/schema", "packages/schema", "schema"),
        ],
        [
          { id: "bare", kind: "edge", from: "@gwenjs/app", allow: [], record: "0008" },
          edge("kit", "@gwenjs/kit", []),
          { id: "blank", kind: "edge", from: "@gwenjs/schema", allow: [], record: "0008", fix: "" },
        ],
      ),
      "packages/app/package.json": "{}\n",
      "packages/kit/package.json": "{}\n",
      "packages/schema/package.json": "{}\n",
      ...adrFile,
      ...cargo,
    },
    (dir) => {
      const result = run(dir, ["--check"]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /rule bare: missing fix/);
      assert.match(result.stderr, /rule blank: missing fix/);
      assert.doesNotMatch(result.stderr, /rule kit: missing fix/);
    },
  );
});

/** A tree of one package per `[name, role]`, with the edges of `allow` and, if given, `roles`. */
function roleTree(packages, allow, roles) {
  const units = packages.map(([name, role]) => unit(`@gwenjs/${name}`, `packages/${name}`, role));
  const rules = packages.map(([name]) =>
    edge(name, `@gwenjs/${name}`, (allow[name] ?? []).map((to) => `@gwenjs/${to}`)),
  );
  const tree = { "architecture/map.json": `${JSON.stringify({ roles, units, rules })}\n` };
  for (const [name] of packages) tree[`packages/${name}/package.json`] = "{}\n";
  return { ...tree, ...adrFile, ...cargo };
}
function refused(tree, lines) {
  withTree(tree, (dir) => {
    const result = run(dir, ["--check"]);
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(result.stderr.trim().split("\n"), lines);
  });
}
function accepted(tree) {
  withTree(tree, (dir) => {
    const written = run(dir, ["--write"]);
    assert.equal(written.status, 0, written.stderr);
    const checked = run(dir, ["--check"]);
    assert.equal(checked.status, 0, checked.stderr);
  });
}
const ROLES = ["core", "plugin", "bridge", "contract", "schema", "tooling", "kit"];

test("a unit with a role outside the roles list is refused", () => {
  const packages = [
    ["a", "core"],
    ["b", "gadget"],
  ];
  refused(roleTree(packages, {}, ROLES), ["unit @gwenjs/b: unknown role gadget"]);
  refused(roleTree(packages, {}, []), [
    "unit @gwenjs/a: unknown role core",
    "unit @gwenjs/b: unknown role gadget",
  ]);
  accepted(roleTree(packages, {}, undefined));
});

test("only a kit may be allowed to import a kit", () => {
  const packages = [
    ["plug", "plugin"],
    ["tool", "tooling"],
    ["base", "plugin"],
    ["one", "kit"],
    ["two", "kit"],
  ];
  const allow = { plug: ["one"], tool: ["two"], one: ["base", "two"] };
  refused(roleTree(packages, allow, ROLES), [
    "rule plug: @gwenjs/plug must not import the kit @gwenjs/one",
    "rule tool: @gwenjs/tool must not import the kit @gwenjs/two",
  ]);
  accepted(roleTree(packages, { one: ["base", "two"] }, ROLES));
  accepted(roleTree(packages, allow, undefined));
});

test("the real map lists the role kit and passes check", () => {
  const parsed = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  assert.deepEqual(parsed.roles, ROLES);
  const checked = run(root, ["--check"]);
  assert.equal(checked.status, 0, checked.stderr);
});
