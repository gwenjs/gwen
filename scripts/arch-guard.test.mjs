import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/arch-guard.mjs");
const BASELINE = "architecture/baseline.json";
const MAP = "architecture/map.json";
const FIX = "keep the import inside the unit";
const MAP_LABEL = "arch-map-" + "approved";
function git(dir, args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  env.GIT_AUTHOR_NAME = env.GIT_COMMITTER_NAME = "Fixture";
  env.GIT_AUTHOR_EMAIL = env.GIT_COMMITTER_EMAIL = "fixture@example.com";
  const result = spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}
function write(dir, rel, text) {
  mkdirSync(join(dir, dirname(rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}
function scenario(baseFiles, headFiles, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "arch-guard-"));
  try {
    git(dir, ["init", "-b", "base"]);
    for (const [rel, text] of Object.entries(baseFiles)) write(dir, rel, text);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "base"]);
    git(dir, ["checkout", "-b", "change"]);
    for (const [rel, text] of Object.entries(headFiles)) write(dir, rel, text);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "--allow-empty", "-m", "head"]);
    const bin = join(dir, "bin");
    const marker = join(dir, "gh-called");
    mkdirSync(bin);
    const exitCode = options.exitCode ?? 1;
    const json = JSON.stringify({ labels: (options.labels ?? []).map((name) => ({ name })) });
    writeFileSync(
      join(bin, "gh"),
      `#!/bin/sh\ntouch '${marker}'\nif [ ${exitCode} -ne 0 ]; then exit ${exitCode}; fi\nprintf '%s\\n' '${json}'\nexit 0\n`,
    );
    chmodSync(join(bin, "gh"), 0o755);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}` };
    for (const key of Object.keys(env))
      if (key.startsWith("GIT_") || key.startsWith("NODE_TEST") || key === "NODE_CHANNEL_FD")
        delete env[key];
    Object.assign(
      env,
      {
        HYGIENE_BASE: "base",
        PR_NUMBER: "12",
        PR_REPO: "gwenjs/gwen",
        GH_TOKEN: "fixture",
        GITHUB_TOKEN: "",
        GITHUB_STEP_SUMMARY: join(dir, "step-summary.txt"),
      },
      options.env ?? {},
    );
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env });
    const summaryFile = join(dir, "step-summary.txt");
    return {
      result,
      read: existsSync(marker),
      summary: existsSync(summaryFile) ? readFileSync(summaryFile, "utf8") : "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function unit(id, path) {
  return { id, kind: "package", path: path ?? `packages/${id.slice(8)}`, role: "core" };
}
function edge(id, from, allow, scope) {
  const rule = { id, kind: "edge", from, allow, record: "0008", fix: FIX };
  if (scope) rule.scope = scope;
  return rule;
}
function namesRule(id, from, allow) {
  return { id, kind: "names", from, allow, record: "0008", fix: FIX };
}
function entry(over = {}) {
  return {
    rule: "edge:@gwenjs/a",
    file: "packages/a/src/old.ts",
    to: "@gwenjs/b",
    from: "@gwenjs/a",
    count: 1,
    ...over,
  };
}
function stable() {
  const ids = ["@gwenjs/a", "@gwenjs/b", "@gwenjs/c"];
  return { units: ids.map((id) => unit(id)), rules: ids.map((id) => edge(`edge:${id}`, id, [])) };
}
function tree(entries, units, rules) {
  return {
    [BASELINE]: `${JSON.stringify({ entries })}\n`,
    [MAP]: `${JSON.stringify({ units, rules })}\n`,
  };
}
function pair(baseEntries, headEntries, options) {
  const map = stable();
  return scenario(
    tree(baseEntries, map.units, map.rules),
    tree(headEntries, map.units, map.rules),
    options,
  );
}
function maps(baseRules, headRules, baseUnits, headUnits, options) {
  const units = baseUnits ?? [unit("@gwenjs/a"), unit("@gwenjs/b"), unit("@gwenjs/c")];
  return scenario(tree([], units, baseRules), tree([], headUnits ?? units, headRules), options);
}
function status(done, code) {
  assert.equal(done.result.status, code, done.result.stderr);
}
const a = "@gwenjs/a";
const b = "@gwenjs/b";
const c = "@gwenjs/c";
const quiet = { exitCode: 1 };
const edges = [edge(`edge:${a}`, a, [b]), edge(`edge:${b}`, b, []), edge(`edge:${c}`, c, [])];
test("a baseline entry added without the label fails and names it", () => {
  const added = pair([], [entry({ file: "packages/a/src/new.ts" })]);
  status(added, 1);
  assert.match(
    added.result.stderr,
    /rule edge:@gwenjs\/a file packages\/a\/src\/new.ts to @gwenjs\/b count 1/,
  );
  assert.equal(added.result.stderr.includes("arch-exception"), true);
  const higher = pair([entry({ count: 1 })], [entry({ count: 2 })]);
  status(higher, 1);
  assert.match(
    higher.result.stderr,
    /rule edge:@gwenjs\/a file packages\/a\/src\/old.ts to @gwenjs\/b count 2/,
  );
});
test("an added entry with label, ticket and reason passes and is in the summary", () => {
  const first = entry({ file: "packages/a/src/one.ts", ticket: "#12", reason: "tracked" });
  const second = entry({ file: "packages/a/src/two.ts", ticket: "#12", reason: "also tracked" });
  const done = pair([], [first, second], { exitCode: 0, labels: ["arch-exception"] });
  status(done, 0);
  assert.match(done.result.stdout, /packages\/a\/src\/one.ts/);
  assert.match(done.result.stdout, /packages\/a\/src\/two.ts/);
  assert.match(done.summary, /packages\/a\/src\/one.ts/);
  assert.match(done.summary, /packages\/a\/src\/two.ts/);
});
test("an added entry without ticket or reason fails even with the label", () => {
  const label = { exitCode: 0, labels: ["arch-exception"] };
  for (const item of [
    entry({ file: "packages/a/src/missing.ts" }),
    entry({ file: "packages/a/src/empty.ts", ticket: "#12", reason: "" }),
    entry({ file: "packages/a/src/bare.ts", ticket: "12", reason: "because" }),
  ]) {
    const done = pair([], [item], label);
    status(done, 1);
    assert.match(done.result.stderr, new RegExp(item.file.replaceAll("/", "\\/")));
  }
});
test("a baseline that only shrinks passes and reads no label", () => {
  const kept = entry({ file: "packages/a/src/keep.ts" });
  const lower = entry({ file: "packages/a/src/lower.ts", count: 2 });
  const shrunk = pair(
    [
      kept,
      entry({ file: "packages/a/src/gone-a.ts" }),
      entry({ file: "packages/a/src/gone-b.ts" }),
      lower,
    ],
    [kept, entry({ file: "packages/a/src/lower.ts", count: 1 })],
    { exitCode: 1 },
  );
  status(shrunk, 0);
  assert.equal(shrunk.read, false);
});
test("a loosened map fails without the map label", () => {
  const gained = maps(edges, [edge(`edge:${a}`, a, [b, c]), edges[1], edges[2]]);
  status(gained, 1);
  assert.match(gained.result.stderr, /edge-allowed edge:@gwenjs\/a @gwenjs\/a -> @gwenjs\/c/);
  assert.equal(gained.result.stderr.includes(MAP_LABEL), true);
  const removed = maps(edges, [edges[0], edges[2]]);
  status(removed, 1);
  assert.match(removed.result.stderr, /rule-removed edge:@gwenjs\/b/);
  const both = [edges[0], edges[1]];
  const left = [unit(a), unit(b)];
  const added = maps(both, both, left, [...left, unit(c)]);
  status(added, 1);
  assert.match(added.result.stderr, /unit-added @gwenjs\/c/);
  const same = [edge(`edge:${a}`, a, []), edges[1]];
  const moved = maps(same, same, [unit(a, "p/a"), unit(b)], [unit(a, "p/x"), unit(b)]);
  status(moved, 1);
  assert.match(moved.result.stderr, /unit-changed @gwenjs\/a/);
});
test("an edge rule scope from test to all fails without the map label", () => {
  const opened = maps(
    [edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b"], "test"), edges[1]],
    [edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b"], "all"), edges[1]],
  );
  status(opened, 1);
  assert.match(opened.result.stderr, /edge:@gwenjs\/a/);
  assert.match(opened.result.stderr, /@gwenjs\/a -> @gwenjs\/b/);
});
test("a tightened map passes with no label", () => {
  const wide = [edge(`edge:${a}`, a, [b, c]), edges[1], edges[2]];
  const narrow = [edge(`edge:${a}`, a, [b]), edges[1], edges[2]];
  const lost = maps(wide, narrow, undefined, undefined, quiet);
  status(lost, 0);
  const dropped = maps(edges, edges, [unit(a), unit(b), unit(c)], [unit(a), unit(b)], quiet);
  status(dropped, 0);
});
test("an edge rule scope from all to test passes with no label", () => {
  const closed = maps(
    [edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b"], "all"), edges[1]],
    [edge("edge:@gwenjs/a", "@gwenjs/a", ["@gwenjs/b"], "test"), edges[1]],
    undefined,
    undefined,
    { exitCode: 1 },
  );
  status(closed, 0);
});
test("a file moved inside its unit needs no label", () => {
  const moved = pair(
    [entry({ file: "packages/a/src/old.ts" })],
    [entry({ file: "packages/a/src/new.ts" })],
    { exitCode: 1 },
  );
  status(moved, 0);
  assert.equal(moved.read, false);
});
test("a file moved to another unit counts as growth and needs the label", () => {
  const moved = pair(
    [entry({ file: "packages/a/src/old.ts", from: "@gwenjs/a" })],
    [entry({ file: "packages/b/src/old.ts", from: "@gwenjs/b" })],
  );
  status(moved, 1);
  assert.match(moved.result.stderr, /packages\/b\/src\/old.ts/);
  assert.equal(moved.result.stderr.includes("arch-exception"), true);
});
test("an unreadable label fails the guard when the baseline grew", () => {
  status(pair([], [entry({ file: "packages/a/src/new.ts" })], { exitCode: 1 }), 1);
  status(pair([entry()], [entry()], { exitCode: 1 }), 0);
});
test("a names set that gains a unit is a map loosening", () => {
  const gained = maps(
    [edge("edge:@gwenjs/a", "@gwenjs/a", []), namesRule("names", "@gwenjs/a", [])],
    [edge("edge:@gwenjs/a", "@gwenjs/a", []), namesRule("names", "@gwenjs/a", ["@gwenjs/b"])],
  );
  status(gained, 1);
  assert.match(gained.result.stderr, /edge-allowed names @gwenjs\/a -> @gwenjs\/b \(names\)/);
  const removed = maps(
    [edge("edge:@gwenjs/a", "@gwenjs/a", []), namesRule("names", "@gwenjs/a", [])],
    [edge("edge:@gwenjs/a", "@gwenjs/a", [])],
  );
  status(removed, 1);
  assert.match(removed.result.stderr, /rule-removed names/);
});
test("an invalid head baseline fails even with both labels", () => {
  const map = stable();
  const base = tree([entry()], map.units, map.rules);
  const head = tree([entry()], map.units, map.rules);
  head[BASELINE] = "{\n";
  const broken = scenario(base, head, { exitCode: 0, labels: ["arch-exception", MAP_LABEL] });
  status(broken, 1);
  assert.match(broken.result.stderr, /invalid JSON/);
});
test("a baseline absent at base counts as empty", () => {
  const map = stable();
  const absent = scenario(
    { [MAP]: `${JSON.stringify({ units: map.units, rules: map.rules })}\n` },
    tree([entry({ file: "packages/a/src/new.ts" })], map.units, map.rules),
    { exitCode: 1 },
  );
  status(absent, 1);
  assert.match(absent.result.stderr, /packages\/a\/src\/new.ts/);
  assert.match(absent.result.stderr, /count 1/);
});
test("a git read failure keeps the label required", () => {
  const map = stable();
  const body = tree([entry()], map.units, map.rules);
  const denied = scenario(body, body, { exitCode: 1, env: { HYGIENE_BASE: "no-such-ref" } });
  status(denied, 1);
  assert.equal(denied.result.stderr.includes("arch-exception"), true);
  const allowed = scenario(body, body, {
    exitCode: 0,
    labels: ["arch-exception", MAP_LABEL],
    env: { HYGIENE_BASE: "no-such-ref" },
  });
  status(allowed, 0);
});
function expectLoosened(base, head, id) {
  const done = maps(base, head);
  status(done, 1);
  const hit = new RegExp(`rule-changed ${id}`).test(done.result.stderr);
  assert.equal(hit && done.result.stderr.includes(MAP_LABEL), true);
}
test("a names rule that gains from is a map loosening", () => {
  const names = { id: "names", kind: "names" };
  expectLoosened([names], [{ ...names, from: "b" }], "names");
});
test("an edge rule whose from leaves its unit is a map loosening", () => {
  const was = edge("edge:@gwenjs/a", "@gwenjs/a", []);
  expectLoosened([was], [edge("edge:@gwenjs/a", "@gwenjs/missing", [])], "edge:@gwenjs/a");
});
test("an edge rule whose kind changes is a map loosening", () => {
  const head = edge("edge:@gwenjs/a", "@gwenjs/a", []);
  head.kind = "off";
  expectLoosened([edge("edge:@gwenjs/a", "@gwenjs/a", [])], [head], "edge:@gwenjs/a");
});
function layersRule(layers) {
  return { id: "layers:@gwenjs/a", kind: "layers", unit: a, layers, record: "0008", fix: FIX };
}
function expectChanged(base, head, id) {
  expectLoosened([base], [head], id);
  const same = maps([base], [base], undefined, undefined, quiet);
  status(same, 0);
}
test("a layers change is a map loosening", () => {
  const base = layersRule([
    { name: "kernel", paths: ["types/", "utils/"] },
    { name: "engine", paths: ["engine/"] },
  ]);
  const id = "layers:@gwenjs/a";
  expectChanged(
    base,
    layersRule([
      { name: "kernel", paths: ["types/"] },
      { name: "engine", paths: ["engine/"] },
    ]),
    id,
  );
  expectChanged(base, layersRule([base.layers[0]]), id);
  expectChanged(base, layersRule([...base.layers, { name: "extra", paths: ["extra/"] }]), id);
});
test("a forbidden-name change is a map loosening", () => {
  const base = { id: "forbidden-name:X", kind: "forbidden-name", from: a, name: "GwenEngine" };
  expectChanged(base, { ...base, name: "Other" }, "forbidden-name:X");
});
test("a forbidden-name public or expose change is a map loosening", () => {
  const base = { id: "forbidden-name:X", kind: "forbidden-name", from: a, name: "GwenEngine" };
  const id = "forbidden-name:X";
  expectChanged(base, { ...base, expose: ["createEngine"] }, id);
  expectChanged(base, { ...base, public: "api.snap.json" }, id);
  const listed = { ...base, public: "api.snap.json", expose: ["createEngine"] };
  expectChanged(listed, { ...listed, expose: ["createEngine", "useEngine"] }, id);
  expectChanged(listed, { ...listed, public: "other.snap.json" }, id);
  expectChanged(listed, base, id);
});
test("an identifiers change is a map loosening", () => {
  const base = {
    id: "identifiers:@gwenjs/a",
    kind: "identifiers",
    from: a,
    words: ["physics"],
    allow: ["physicsHz"],
  };
  expectChanged(base, { ...base, words: [] }, "identifiers:@gwenjs/a");
  expectChanged(base, { ...base, allow: ["physicsHz", "physicsDt"] }, "identifiers:@gwenjs/a");
});
test("a size max change is a map loosening", () => {
  const base = { id: "size:ts", kind: "size", max: 500 };
  expectChanged(base, { ...base, max: 600 }, "size:ts");
  expectChanged(base, { ...base, max: 400 }, "size:ts");
});
