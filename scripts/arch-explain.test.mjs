import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(repo, "scripts/arch-explain.mjs");
const USAGE = "node scripts/arch-explain.mjs [--root <dir>] <path>\n";
const ADR = "internals-docs/adr/0008-layering.md";
const TITLE = "# Layering title\n";

function run(cwd, args) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8" });
}
function unit(id, path, role, kind = "package") {
  return { id, kind, path, role };
}
function edge(id, from, allow, extra = {}) {
  return { id, kind: "edge", from, allow, record: "0008", ...extra };
}
function relative(extra = {}) {
  return { id: "relative-import", kind: "relative-import", record: "0008", ...extra };
}
function map(units, rules) {
  return `${JSON.stringify({ units, rules })}\n`;
}
function text(lines) {
  return `${lines.join("\n")}\n`;
}
function withTree(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), "arch-explain-"));
  const linkParent = mkdtempSync(join(tmpdir(), "arch-explain-link-"));
  const link = join(linkParent, "root");
  symlinkSync(dir, link);
  try {
    for (const [rel, body] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), body);
    }
    fn(dir, link);
  } finally {
    rmSync(linkParent, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}
function explain(cwd, root, args, stdout) {
  const result = run(cwd, ["--root", root, ...args]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, stdout);
}
const owned = [unit("@gwenjs/a", "packages/a", "core"), unit("@gwenjs/b", "packages/b", "plugin")];
const record = { [ADR]: TITLE };

test("explain prints unit, allow set and record for a path inside a unit", () => {
  withTree(
    {
      "architecture/map.json": map(owned, [
        edge("edge-a", "@gwenjs/a", ["@gwenjs/c", "@gwenjs/b"]),
      ]),
      ...record,
    },
    (dir, link) => {
      assert.equal(realpathSync(link), realpathSync(dir));
      const cwd = realpathSync(link);
      explain(
        cwd,
        link,
        ["packages/a/src/main.js"],
        text([
          "unit: @gwenjs/a",
          "kind: package",
          "path: packages/a",
          "role: core",
          "input: packages/a/src/main.js",
          "rule: edge-a",
          "kind: edge",
          "allow: @gwenjs/c, @gwenjs/b",
          "scope: all",
          "record: 0008 internals-docs/adr/0008-layering.md Layering title",
        ]),
      );
    },
  );
});

test("explain resolves directory, missing, dot-slash and absolute paths", () => {
  withTree(
    {
      "architecture/map.json": map(owned, [edge("edge-a", "@gwenjs/a", ["@gwenjs/b"])]),
      ...record,
    },
    (dir, link) => {
      mkdirSync(join(dir, "packages/a/src"), { recursive: true });
      const cwd = realpathSync(link);
      const sub = join(link, "packages/a");
      const body = (input) =>
        text([
          "unit: @gwenjs/a",
          "kind: package",
          "path: packages/a",
          "role: core",
          `input: ${input}`,
          "rule: edge-a",
          "kind: edge",
          "allow: @gwenjs/b",
          "scope: all",
          "record: 0008 internals-docs/adr/0008-layering.md Layering title",
        ]);
      explain(cwd, link, ["packages/a"], body("packages/a"));
      explain(cwd, link, ["packages/a/missing.js"], body("packages/a/missing.js"));
      explain(cwd, link, ["./packages/a/src/main.js"], body("packages/a/src/main.js"));
      explain(cwd, link, [join(link, "packages/a/src/main.js")], body("packages/a/src/main.js"));
      explain(realpathSync(sub), link, ["src/main.js"], body("packages/a/src/main.js"));
    },
  );
});

test("explain prints none, scope all and scope test labels", () => {
  withTree(
    {
      "architecture/map.json": map(owned, [
        edge("edge-a", "@gwenjs/a", [], { scope: "test" }),
        relative(),
      ]),
      ...record,
    },
    (_dir, link) => {
      explain(
        realpathSync(link),
        link,
        ["packages/a/src/main.js"],
        text([
          "unit: @gwenjs/a",
          "kind: package",
          "path: packages/a",
          "role: core",
          "input: packages/a/src/main.js",
          "rule: edge-a",
          "kind: edge",
          "allow: none",
          "scope: from tests and bench only",
          "record: 0008 internals-docs/adr/0008-layering.md Layering title",
          "rule: relative-import",
          "kind: relative-import",
          "scope: all",
          "record: 0008 internals-docs/adr/0008-layering.md Layering title",
        ]),
      );
    },
  );
});

test("explain prints the relative-import block without an allow line", () => {
  withTree(
    {
      "architecture/map.json": map(owned, [
        edge("edge-a", "@gwenjs/a", ["@gwenjs/b"]),
        relative({ scope: "test" }),
      ]),
      ...record,
    },
    (_dir, link) => {
      const result = run(realpathSync(link), ["--root", link, "packages/a/src/main.js"]);
      assert.equal(result.status, 0, result.stderr);
      const lines = result.stdout.split("\n");
      const at = lines.indexOf("rule: relative-import");
      assert.deepEqual(lines.slice(at), [
        "rule: relative-import",
        "kind: relative-import",
        "scope: from tests and bench only",
        "record: 0008 internals-docs/adr/0008-layering.md Layering title",
        "",
      ]);
    },
  );
});

test("explain prints no dependency rule for a crate unit", () => {
  withTree(
    {
      "architecture/map.json": map(
        [unit("gwen-core", "crates/gwen-core", "core", "crate")],
        [relative()],
      ),
      ...record,
      "crates/gwen-core/src/lib.rs": "\n",
    },
    (_dir, link) => {
      const stdout = text([
        "unit: gwen-core",
        "kind: crate",
        "path: crates/gwen-core",
        "role: core",
        "input: crates/gwen-core/src/lib.rs",
        "no dependency rule applies",
      ]);
      const result = run(realpathSync(link), ["--root", link, "crates/gwen-core/src/lib.rs"]);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, stdout);
      assert.equal(result.stdout.includes("rule:"), false);
    },
  );
});

test("explain exits 1 and names a path no unit owns", () => {
  withTree(
    {
      "architecture/map.json": map(
        [unit("@gwenjs/physics3d", "packages/physics3d", "plugin")],
        [edge("edge-p", "@gwenjs/physics3d", [])],
      ),
      ...record,
      "README.md": "\n",
    },
    (_dir, link) => {
      const cwd = realpathSync(link);
      const fail = (arg, path) => {
        const result = run(cwd, ["--root", link, arg]);
        assert.equal(result.status, 1);
        assert.equal(result.stdout, "");
        assert.equal(result.stderr, `no unit owns ${path}\n`);
      };
      fail("packages/physics3d-fracture/x", "packages/physics3d-fracture/x");
      fail("README.md", "README.md");
      fail("../x", "../x");
      fail("./../x", "../x");
    },
  );
});

test("explain exits 2 on zero paths, two paths and an unknown option", () => {
  const fail = (args) => {
    const result = run(repo, args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, USAGE);
  };
  fail([]);
  fail(["packages/a", "packages/b"]);
  fail(["--nope"]);
  fail(["--root"]);
  fail(["--root", repo, "packages/a", "packages/b"]);
});

test("explain prints the same bytes twice", () => {
  withTree(
    {
      "architecture/map.json": map(owned, [edge("edge-a", "@gwenjs/a", ["@gwenjs/b"])]),
      ...record,
    },
    (_dir, link) => {
      const cwd = realpathSync(link);
      const first = run(cwd, ["--root", link, "packages/a/src/main.js"]);
      const second = run(cwd, ["--root", link, "packages/a/src/main.js"]);
      assert.equal(first.status, 0, first.stderr);
      assert.equal(second.status, 0, second.stderr);
      assert.equal(first.stdout, second.stdout);
      assert.equal(first.stderr, second.stderr);
      assert.equal(first.stdout.split("\n")[0], "unit: @gwenjs/a");
    },
  );
});

test("explain fails on a missing map and on a record with no file or two files", () => {
  const fail = (files, stderr) => {
    withTree(files, (_dir, link) => {
      const result = run(realpathSync(link), ["--root", link, "packages/app/src/main.js"]);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr, stderr);
    });
  };
  const app = [unit("@gwenjs/app", "packages/app", "tooling")];
  const broken = (recordId, extra = {}) =>
    map(app, [edge("edge-app", "@gwenjs/app", [], { record: recordId, ...extra }), relative()]);
  fail({}, "architecture/map.json is missing\n");
  fail({ "architecture/map.json": "{" }, "architecture/map.json is invalid\n");
  fail({ "architecture/map.json": broken("0009"), ...record }, "record 0009 matches no file\n");
  fail(
    {
      "architecture/map.json": broken("0009"),
      ...record,
      "internals-docs/adr/0009-a.md": "# A\n",
      "internals-docs/adr/0009-b.md": "# B\n",
    },
    "record 0009 matches two files\n",
  );
  fail(
    {
      "architecture/map.json": broken("0009"),
      ...record,
      "internals-docs/adr/0009-a.md": "# A\n",
      "internals-docs/adr/0009-b.md": "# B\n",
      "internals-docs/adr/0009-c.md": "# C\n",
    },
    "record 0009 matches 3 files\n",
  );
  withTree(
    {
      "architecture/map.json": map(owned, [
        edge("edge-a", "@gwenjs/a", [], { record: "0008" }),
        edge("edge-b", "@gwenjs/b", [], { record: "0009" }),
        relative(),
      ]),
      ...record,
    },
    (_dir, link) => {
      const result = run(realpathSync(link), ["--root", link, "packages/a/src/main.js"]);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.split("\n")[0], "unit: @gwenjs/a");
    },
  );
  withTree(
    {
      "architecture/map.json": map(
        [unit("gwen-core", "crates/gwen-core", "core", "crate")],
        [{ id: "relative-import", kind: "relative-import", record: "0009" }],
      ),
      "crates/gwen-core/src/lib.rs": "\n",
    },
    (_dir, link) => {
      const result = run(realpathSync(link), ["--root", link, "crates/gwen-core/src/lib.rs"]);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.includes("rule:"), false);
      assert.match(result.stdout, /^unit: gwen-core\n[\s\S]*no dependency rule applies\n$/);
    },
  );
});

test("explain answers every unit of the committed map from another cwd", () => {
  const parsed = JSON.parse(readFileSync(join(repo, "architecture/map.json"), "utf8"));
  const cwd = realpathSync(tmpdir());
  for (const item of parsed.units) {
    const result = run(cwd, [item.path]);
    assert.equal(result.status, 0, `${item.id}\n${result.stderr}`);
    assert.equal(result.stdout.split("\n")[0], `unit: ${item.id}`);
    const records = result.stdout.split("\n").filter((line) => line.startsWith("record: "));
    if (item.kind === "package") assert.equal(records.length > 0, true, item.id);
    for (const line of records) {
      const path = line.slice("record: ".length).split(" ")[1];
      assert.equal(readFileSync(join(repo, path), "utf8").length > 0, true, path);
    }
  }
});

test("explain prints the words and the allowed names of an identifiers rule of the unit", () => {
  const rule = {
    id: "identifiers-a",
    kind: "identifiers",
    from: "@gwenjs/a",
    words: ["physics", "Physics"],
    allow: ["physicsHz"],
    record: "0008",
    fix: "rename it",
  };
  withTree(
    {
      "architecture/map.json": map(owned, [edge("edge-a", "@gwenjs/a", []), rule, relative()]),
      ...record,
    },
    (dir) => {
      const own = run(dir, ["--root", dir, "packages/a/src/x.ts"]);
      assert.equal(own.status, 0, own.stderr);
      assert.match(
        own.stdout,
        /rule: identifiers-a\nkind: identifiers\nwords: physics, Physics\nallow: physicsHz\nscope: all\nrecord: 0008 /,
      );
      const other = run(dir, ["--root", dir, "packages/b/src/x.ts"]);
      assert.equal(other.status, 0, other.stderr);
      assert.equal(other.stdout.includes("identifiers-a"), false);
    },
  );
});
