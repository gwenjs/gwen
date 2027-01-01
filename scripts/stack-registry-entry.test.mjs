// scripts/stack/registry-entry.mjs, started as the conformance job starts it (gwen#2364). git is real:
// local bare repositories stand for gwenjs/modules and for the plugin, with a real merge commit.
// fixtures/registry-entry/contract.mjs is scripts/contract.mjs of gwenjs/modules at f69069d, verbatim.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { cleanGitEnv } from "./stack/version.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, "stack/registry-entry.mjs");
const CONTRACT = readFileSync(join(here, "fixtures/registry-entry/contract.mjs"), "utf8");

const NAME = "@gwenjs/renderer-html";
const UNREAD = "gwenjs/modules could not be read from GitHub";
const MISTAKE = "a mistake of GWEN, not of your plugin";
const ENTRY = {
  provides: ["a"],
  requires: { plugins: ["p"], services: ["s"], optional: ["o"] },
  hookNamespace: "h",
};
const OLD = { requires: { optional: ["cameraManager"] } };
const NEW = { requires: { optional: ["cameraManager", "screenService"] } };

/** The order the author reads, after the two values. */
function order(file, name = NAME) {
  return `First open a pull request on the branch integration/hooks of https://github.com/gwenjs/modules that writes the new value in the entry of ${name} in ${file}; once it is merged, run this job again.`;
}

/** A package.json with a "gwen" keyword and a nested "gwen" key before the real one. */
function manifest(gwen, name = NAME) {
  const text = { name, keywords: ["gwen"], config: { gwen: true }, gwen };
  return `${JSON.stringify(text, null, 2)}\n`;
}

/** The line of the top-level "gwen" key, 1 without one. */
function gwenLine(text) {
  return Math.max(1, text.split("\n").findIndex((line) => line.startsWith('  "gwen":')) + 1);
}

function entry(contract, name = NAME) {
  return { name: "plugin", npm: name, ...contract };
}

const gitEnv = {
  ...cleanGitEnv(),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.com",
  GIT_COMMITTER_NAME: "Fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.com",
};

function git(cwd, ...args) {
  const done = spawnSync("git", args, { cwd, env: gitEnv, encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
  return done.stdout.trim();
}

function commit(repo, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git(repo, "add", "-A");
  git(repo, "commit", "--quiet", "--allow-empty", "-m", "fixture");
}

function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), "registry-entry-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let count = 0;
  const fresh = (name) => {
    const path = join(dir, `${++count}-${name}`);
    mkdirSync(path);
    return path;
  };
  const bareOf = (work) => {
    const bare = fresh("bare.git");
    git(dir, "clone", "--quiet", "--bare", work, bare);
    return pathToFileURL(bare).href;
  };

  /** gwenjs/modules. A string is the whole file, null leaves it out. */
  const modules = ({
    registry = [],
    pending = null,
    contract = CONTRACT,
    branch = "integration/hooks",
  } = {}) => {
    const work = fresh("modules");
    git(work, "init", "--quiet", `--initial-branch=${branch}`);
    const top = { version: "1", generatedAt: "2026-04-07T00:00:00.000Z", presets: [] };
    const files = {
      "registry.json": Array.isArray(registry)
        ? JSON.stringify({ ...top, modules: registry })
        : registry,
      "pending.json": Array.isArray(pending) ? JSON.stringify({ modules: pending }) : pending,
      "scripts/contract.mjs": contract,
    };
    commit(work, Object.fromEntries(Object.entries(files).filter(([, text]) => text !== null)));
    return bareOf(work);
  };

  /** A shallow checkout of the merge commit of a pull request, as actions/checkout leaves it. */
  const plugin = ({ base, head, at = "" }) => {
    const work = fresh("work");
    const path = join(at, "package.json");
    git(work, "init", "--quiet", "--initial-branch=main");
    commit(work, { "README.md": "plugin\n", ...(base !== undefined && { [path]: base }) });
    git(work, "checkout", "--quiet", "-b", "change");
    commit(work, { [path]: head });
    git(work, "checkout", "--quiet", "main");
    git(work, "merge", "--quiet", "--no-ff", "-m", "merge", "change");
    const checkout = fresh("checkout");
    git(dir, "clone", "--quiet", "--depth", "1", bareOf(work), checkout);
    return { checkout, head, sha: git(checkout, "rev-parse", "HEAD") };
  };

  /** Starts the script with an environment of its own. Async: a server of this process must answer. */
  const run = (url, repo, { args = [], env = {}, cwd = repo.checkout } = {}) => {
    const temp = fresh("tmp");
    const began = Date.now();
    const child = spawn(process.execPath, [SCRIPT, "--modules", url, ...args], {
      cwd,
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        TMPDIR: temp,
        LC_ALL: "C",
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_SHA: repo.sha,
        ...env,
      },
      timeout: 60_000,
      killSignal: "SIGKILL",
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (data) => (stdout += data));
    child.stderr.on("data", (data) => (stderr += data));
    return new Promise((resolve) => {
      child.on("close", (status) => {
        const lines = stdout.split("\n").filter((line) => line !== "");
        resolve({ status, stdout, stderr, lines, temp, ms: Date.now() - began });
      });
    });
  };

  return { dir, fresh, modules, plugin, run };
}

/** A server that takes the request and never answers. */
async function silentServer() {
  const sockets = new Set();
  let requests = 0;
  const server = createServer(() => {
    requests += 1;
  });
  server.on("connection", (socket) => sockets.add(socket));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/modules.git`,
    requests: () => requests,
    close() {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

/** The run is green and its one line is a warning with these texts. */
function assertWarning(result, ...texts) {
  assert.equal(result.lines.length, 1, result.stdout + result.stderr);
  assert.match(result.lines[0] ?? "", /^::warning[ :]/);
  for (const text of texts) assert.equal(result.stdout.includes(text), true, result.stdout);
  assert.equal(result.status, 0, result.stderr);
}

test("an added optional service is an error with the order", async (t) => {
  const box = sandbox(t);
  const repo = box.plugin({ base: manifest(OLD), head: manifest(NEW) });
  const result = await box.run(box.modules({ registry: [entry(OLD)] }), repo);
  assert.deepEqual(result.lines, [
    `::error file=package.json,line=${gwenLine(repo.head)}::${NAME}: gwen.requires.optional is [cameraManager, screenService], registry.json says [cameraManager]. ${order("registry.json")}`,
  ]);
  assert.equal(result.status, 1, result.stderr);
});

test("each compared field changed here is an error", async (t) => {
  const box = sandbox(t);
  const url = box.modules({ registry: [entry(ENTRY)] });
  const requires = (key, value) => ({ ...ENTRY, requires: { ...ENTRY.requires, [key]: value } });
  const cases = [
    [{ ...ENTRY, provides: ["a", "b"] }, "gwen.provides is [a, b], registry.json says [a]"],
    [requires("plugins", ["p", "q"]), "gwen.requires.plugins is [p, q], registry.json says [p]"],
    [requires("services", ["t"]), "gwen.requires.services is [t], registry.json says [s]"],
    [requires("optional", undefined), "gwen.requires.optional is [], registry.json says [o]"],
    [{ ...ENTRY, hookNamespace: "i" }, 'gwen.hookNamespace is "i", registry.json says "h"'],
  ];
  for (const [gwen, text] of cases) {
    const repo = box.plugin({ base: manifest(ENTRY), head: manifest(gwen) });
    const result = await box.run(url, repo);
    assert.deepEqual(result.lines, [
      `::error file=package.json,line=${gwenLine(repo.head)}::${NAME}: ${text}. ${order("registry.json")}`,
    ]);
    assert.equal(result.status, 1, result.stderr);
  }

  const removed = box.plugin({ base: manifest(ENTRY), head: manifest(undefined) });
  const result = await box.run(url, removed);
  assert.equal(result.lines.length, 5, result.stdout + result.stderr);
  for (const line of result.lines) {
    assert.match(line, /^::error file=package\.json,line=1::/);
  }
  assert.equal(
    result.lines[4],
    `::error file=package.json,line=1::${NAME}: gwen.hookNamespace is none, registry.json says "h". ${order("registry.json")}`,
  );
  assert.equal(result.status, 1, result.stderr);
});

test("a changed field still wrong is an error", async (t) => {
  const box = sandbox(t);
  const url = box.modules({ registry: [entry({ provides: ["x"] })] });
  const repo = box.plugin({
    base: manifest({ provides: ["a"] }),
    head: manifest({ provides: ["a", "b"] }),
  });
  const result = await box.run(url, repo);
  assert.deepEqual(result.lines, [
    `::error file=package.json,line=${gwenLine(repo.head)}::${NAME}: gwen.provides is [a, b], registry.json says [x]. ${order("registry.json")}`,
  ]);
  assert.equal(result.status, 1, result.stderr);
});

test("a new package is judged from nothing", async (t) => {
  const box = sandbox(t);
  const url = box.modules({ registry: [entry({ provides: ["b"], hookNamespace: "h" })] });
  const repo = box.plugin({ head: manifest({ provides: ["a"], hookNamespace: "h" }) });
  const added = await box.run(url, repo);
  assert.deepEqual(added.lines, [
    `::error file=package.json,line=${gwenLine(repo.head)}::${NAME}: gwen.provides is [a], registry.json says [b]. ${order("registry.json")}`,
  ]);
  assert.equal(added.status, 1, added.stderr);

  // The entry alone declares hookNamespace: the new package did not change it from nothing.
  const without = box.plugin({ head: manifest({ provides: ["b"] }) });
  assertWarning(
    await box.run(url, without),
    'gwen.hookNamespace is none, registry.json says "h"',
    "Only a warning: this pull request does not change this field.",
  );
});

test("only a gap made here is an error", async (t) => {
  const box = sandbox(t);
  const url = box.modules({ registry: [entry({ provides: ["a", "b"] })] });
  const two = box.plugin({
    base: manifest({ provides: ["a"] }),
    head: manifest({ provides: ["a"], hookNamespace: "h" }),
  });
  const result = await box.run(url, two);
  const at = `file=package.json,line=${gwenLine(two.head)}`;
  assert.deepEqual(result.lines, [
    `::warning ${at}::${NAME}: gwen.provides is [a], registry.json says [a, b]. ${order("registry.json")} Only a warning: this pull request does not change this field.`,
    `::error ${at}::${NAME}: gwen.hookNamespace is "h", registry.json says none. ${order("registry.json")}`,
  ]);
  assert.equal(result.status, 1, result.stderr);

  const untouched = box.plugin({
    base: manifest({ provides: ["a"] }),
    head: `${JSON.stringify({ name: NAME, version: "2.0.0", gwen: { provides: ["a"] } })}\n`,
  });
  assertWarning(
    await box.run(url, untouched),
    "gwen.provides is [a], registry.json says [a, b]",
    "Only a warning: this pull request does not change this field.",
  );
});

test("a push, another HEAD or broken origin warns", async (t) => {
  const box = sandbox(t);
  const url = box.modules({ registry: [entry(OLD)] });
  const repo = box.plugin({ base: manifest(OLD), head: manifest(NEW) });
  const gap = "gwen.requires.optional is [cameraManager, screenService]";
  assertWarning(
    await box.run(url, repo, { env: { GITHUB_EVENT_NAME: "push" } }),
    gap,
    "Only a warning: this run is not of a pull request.",
  );
  assertWarning(
    await box.run(url, repo, { env: { GITHUB_SHA: "0".repeat(40) } }),
    gap,
    "Only a warning: the checked-out commit is not the merge commit of this run.",
  );
  git(repo.checkout, "remote", "set-url", "origin", join(box.dir, "nowhere"));
  assertWarning(await box.run(url, repo), gap, "the parent commit could not be read (");

  const badParent = box.plugin({ base: "{", head: manifest(NEW) });
  assertWarning(await box.run(url, badParent), gap, "the parent commit could not be read (");

  for (const head of ["{", "null\n", "{}\n"]) {
    assertWarning(
      await box.run(url, box.plugin({ base: manifest(OLD), head })),
      "not compared, the committed package.json could not be read",
    );
  }
});

test("a silent origin ends the fetch in time", async (t) => {
  const box = sandbox(t);
  const url = box.modules({ registry: [entry(OLD)] });
  const repo = box.plugin({ base: manifest(OLD), head: manifest(NEW) });
  const server = await silentServer();
  try {
    git(repo.checkout, "remote", "set-url", "origin", server.url);
    const result = await box.run(url, repo, { args: ["--timeout", "1000"] });
    assertWarning(
      result,
      "gwen.requires.optional is [cameraManager, screenService]",
      "the parent commit could not be read (no answer after 1000 ms)",
    );
    assert.equal(server.requests(), 1);
    assert.equal(result.ms < 20_000, true, `${result.ms} ms`);
  } finally {
    server.close();
  }
});

test("a pending entry below the root names its files", async (t) => {
  const box = sandbox(t);
  const url = box.modules({ registry: [entry({}, "@gwenjs/other")], pending: [entry(OLD)] });
  const repo = box.plugin({ at: "packages/x", base: manifest(OLD), head: manifest(NEW) });
  const result = await box.run(url, repo, { args: ["--dir", "packages/x"] });
  assert.deepEqual(result.lines, [
    `::error file=packages/x/package.json,line=${gwenLine(repo.head)}::${NAME}: gwen.requires.optional is [cameraManager, screenService], pending.json says [cameraManager]. ${order("pending.json")}`,
  ]);
  assert.equal(result.status, 1, result.stderr);
});

test("a rewritten file keeps committed line and values", async (t) => {
  const box = sandbox(t);
  const url = box.modules({ registry: [entry(OLD)] });
  const repo = box.plugin({ at: "packages/x", base: manifest(OLD), head: manifest(NEW) });
  // The stack harness rewrites package.json before this step.
  writeFileSync(
    join(repo.checkout, "packages/x/package.json"),
    JSON.stringify({ name: "@other/name", gwen: OLD }),
  );
  const result = await box.run(url, repo, {
    cwd: box.dir,
    args: ["--dir", join(repo.checkout, "packages/x")],
  });
  assert.deepEqual(result.lines, [
    `::error file=packages/x/package.json,line=${gwenLine(repo.head)}::${NAME}: gwen.requires.optional is [cameraManager, screenService], registry.json says [cameraManager]. ${order("registry.json")}`,
  ]);
  assert.equal(result.status, 1, result.stderr);
});

test("equal or no entry says which", async (t) => {
  const box = sandbox(t);
  const same = (file) => `registry entry: ${NAME}: equal to its entry in ${file}.`;
  const none = `registry entry: ${NAME}: no entry in gwenjs/modules, nothing to compare.`;
  const cases = [
    [{ registry: [entry(NEW)] }, NEW, same("registry.json")],
    // No `provides` where the entry has an empty one.
    [{ registry: [entry({ provides: [], ...NEW })] }, NEW, same("registry.json")],
    [{ registry: [entry({})] }, undefined, same("registry.json")],
    [{ pending: [entry(NEW)] }, NEW, same("pending.json")],
    [{ registry: [entry(OLD, "@gwenjs/other")] }, NEW, none],
    [{ pending: [entry(OLD, "@gwenjs/other")] }, NEW, none],
  ];
  for (const [files, gwen, line] of cases) {
    const repo = box.plugin({ base: manifest(OLD), head: manifest(gwen) });
    const result = await box.run(box.modules(files), repo);
    assert.deepEqual(result.lines, [line], result.stderr);
    assert.equal(result.status, 0, result.stderr);
  }
});

test("an unreachable address or branch warns", async (t) => {
  const box = sandbox(t);
  const repo = box.plugin({ base: manifest(OLD), head: manifest(NEW) });
  const nowhere = pathToFileURL(join(box.dir, "nowhere")).href;
  const noBranch = box.modules({ registry: [entry(OLD)], branch: "main" });
  for (const url of [nowhere, noBranch]) {
    const clone = spawnSync(
      "git",
      ["clone", "--depth", "1", "--branch", "integration/hooks", url, box.fresh("clone")],
      { env: { ...gitEnv, LC_ALL: "C" }, encoding: "utf8" },
    );
    const last = clone.stderr.trim().split("\n").at(-1) ?? "";
    const result = await box.run(url, repo);
    assert.deepEqual(result.lines, [`::warning::${NAME}: not compared, ${UNREAD}: ${last}`]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.ms >= 3000, true, `${result.ms} ms`);
  }
});

test("a silent server is tried twice in time", async (t) => {
  const box = sandbox(t);
  const repo = box.plugin({ base: manifest(OLD), head: manifest(NEW) });
  const server = await silentServer();
  try {
    const result = await box.run(server.url, repo, { args: ["--timeout", "1000"] });
    assert.deepEqual(result.lines, [
      `::warning::${NAME}: not compared, ${UNREAD}: no answer after 1000 ms`,
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(server.requests(), 2);
    assert.equal(result.ms >= 5000 && result.ms < 20_000, true, `${result.ms} ms`);
    assert.deepEqual(readdirSync(result.temp), []);
  } finally {
    server.close();
  }
});

test("broken modules content is a GWEN mistake", async (t) => {
  const box = sandbox(t);
  const repo = box.plugin({ base: manifest(OLD), head: manifest(NEW) });
  const found = [entry(OLD)];
  const cases = [
    { registry: found, contract: null },
    { registry: found, contract: "export const other = 1;\n" },
    { registry: found, contract: 'export const contractDiffs = () => "same";\n' },
    { registry: found, contract: "export const contractDiffs = () => [{ key: 1 }];\n" },
    { registry: "{" },
    { registry: null },
    { registry: JSON.stringify(found) },
    { registry: JSON.stringify({ entries: found }) },
    { pending: "{" },
    { pending: JSON.stringify({}) },
  ];
  for (const files of cases) {
    const result = await box.run(box.modules(files), repo);
    assertWarning(result, MISTAKE, "https://github.com/gwenjs/gwen/issues");
    assert.doesNotMatch(result.stdout, /equal|could not be read from GitHub/);
  }
});

test("hostile values are escaped, summary too", async (t) => {
  const box = sandbox(t);
  const summary = join(box.dir, "summary.md");
  const env = { GITHUB_STEP_SUMMARY: summary };

  const name = "@x/y\r\n::error::forged";
  const unknown = box.plugin({ base: manifest(OLD), head: manifest(NEW, name) });
  const none = await box.run(box.modules(), unknown, { env });
  assert.deepEqual(none.lines, [
    "registry entry: @x/y%0D%0A::error::forged: no entry in gwenjs/modules, nothing to compare.",
  ]);

  const value = "100%\r\n::error::forged";
  const repo = box.plugin({
    at: "a,b:c",
    base: manifest({}),
    head: manifest({ provides: [value] }),
  });
  const url = box.modules({ registry: [entry({})] });
  const result = await box.run(url, repo, { env, args: ["--dir", "a,b:c"] });
  const escaped = "100%25%0D%0A::error::forged";
  assert.deepEqual(result.lines, [
    `::error file=a%2Cb%3Ac/package.json,line=${gwenLine(repo.head)}::${NAME}: gwen.provides is [${escaped}], registry.json says []. ${order("registry.json")}`,
  ]);
  assert.equal(result.status, 1, result.stderr);

  const broken = await box.run(box.modules({ registry: "{" }), repo, {
    env,
    args: ["--dir", "a,b:c"],
  });
  assertWarning(broken, MISTAKE);
  const written = readFileSync(summary, "utf8");
  assert.equal(
    written.includes(
      `${NAME}: gwen.provides is [${value}], registry.json says []. ${order("registry.json")}`,
    ),
    true,
    written,
  );
  assert.equal(written.includes(MISTAKE), true, written);
});

test("every way out removes its temp folder", async (t) => {
  const box = sandbox(t);
  const repo = box.plugin({ base: manifest(OLD), head: manifest(NEW) });
  const ways = [
    [box.modules({ registry: [entry(NEW)] }), "equal to its entry"],
    [box.modules(), "no entry in gwenjs/modules"],
    [box.modules({ registry: [entry(OLD)] }), "::error "],
    [box.modules({ registry: "{" }), MISTAKE],
    [box.modules({ registry: [entry(OLD)], branch: "main" }), UNREAD],
  ];
  for (const [url, text] of ways) {
    const result = await box.run(url, repo);
    assert.equal(result.stdout.includes(text), true, result.stdout + result.stderr);
    assert.deepEqual(readdirSync(result.temp), [], text);
  }
});
