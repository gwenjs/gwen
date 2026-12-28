// scripts/stack/latest-run.mjs, run through the `run:` text of the three lookup steps (#2033).
// gh is a fake first on PATH. git is real: a local repository stands for https://github.com/gwenjs/gwen.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { cleanGitEnv } from "./stack/version.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixtures = join(root, "scripts/fixtures/stack-latest-run");
// Read at the top level: on the base the file does not load, and verify-red copies the fixtures.
const oldRuns = JSON.parse(readFileSync(join(fixtures, "old-runs.json"), "utf8"));
const OLD_RUN = oldRuns.workflow_runs[0].id;
const NEW_RUN = 52269486289;
const OTHER_RUN = 52277677067;
const NO_GREEN = "::error::no green push run of ci.yml on v1-alpha in gwenjs/gwen";

const PLUGIN = {
  workflow: "plugin-conformance.yml",
  job: "conformance",
  scripts: ".gwen-stack/scripts/stack",
};
const MODULES = { workflow: "stack-all.yml", job: "modules", scripts: "scripts/stack" };
const PLAYGROUND = { workflow: "stack-all.yml", job: "playground", scripts: "scripts/stack" };

/** @param {number} id @param {string} [conclusion] */
function ended(id, conclusion = "success") {
  return { id, status: "completed", conclusion };
}

const live = [{ name: "stack-tarballs", expired: false }];

/** The shell text of the step `id: stack-run` of one job. */
function runText({ workflow, job }) {
  const lines = readFileSync(join(root, ".github/workflows", workflow), "utf8").split("\n");
  const from = lines.indexOf(`  ${job}:`);
  assert.notEqual(from, -1, job);
  const step = lines.indexOf("        id: stack-run", from);
  const start = lines.indexOf("        run: |", step);
  assert.equal(step > from && start > step, true, `${workflow} ${job}: stack-run step`);
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() !== "" && !line.startsWith("          ")) break;
    body.push(line.slice(10));
  }
  return body.join("\n");
}

/** A repository of `commits` commits on v1-alpha, a workspace and a fake gh. */
function sandbox(t, commits = 3) {
  const dir = mkdtempSync(join(tmpdir(), "stack-latest-run-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [bin, repo, workspace, temp] = ["bin", "repo", "workspace", "temp"].map((name) => {
    mkdirSync(join(dir, name));
    return join(dir, name);
  });
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh\nexec "${process.execPath}" "${join(fixtures, "fake-gh.mjs")}" "$@"\n`,
  );
  chmodSync(join(bin, "gh"), 0o755);

  const env = cleanGitEnv();
  env.GIT_CONFIG_GLOBAL = "/dev/null";
  env.GIT_CONFIG_NOSYSTEM = "1";
  const git = (args, input) => {
    const done = spawnSync("git", args, { cwd: repo, env, input, encoding: "utf8" });
    assert.equal(done.status, 0, done.stderr);
    return done.stdout;
  };
  git(["init", "--quiet", "--bare", "--initial-branch=v1-alpha"]);
  const stream = Array.from({ length: commits }, (_, index) => {
    const message = `commit ${index}`;
    return `commit refs/heads/v1-alpha\ncommitter Fixture <fixture@example.com> ${1_700_000_000 + index} +0000\ndata ${message.length}\n${message}\n`;
  });
  git(["fast-import", "--quiet"], stream.join(""));
  /** Newest first. */
  const shas = git(["log", "--format=%H", "v1-alpha"]).trim().split("\n");

  const log = join(dir, "gh.log");
  const output = join(dir, "output");
  writeFileSync(log, "");
  writeFileSync(output, "");
  Object.assign(env, {
    PATH: `${bin}:${env.PATH}`,
    FAKE_GH_STATE: join(dir, "state.json"),
    TMPDIR: temp,
    LC_ALL: "C",
    GITHUB_WORKSPACE: workspace,
    GITHUB_OUTPUT: output,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `url.${pathToFileURL(repo).href}.insteadOf`,
    GIT_CONFIG_VALUE_0: "https://github.com/gwenjs/gwen",
  });

  return {
    shas,
    temp,
    /** How many times the push runs of `sha` were asked. */
    asked: (sha) => readFileSync(log, "utf8").split(`head_sha=${sha}&`).length - 1,
    /** Runs the lookup step of `place` with bash -e, as the runner does. */
    lookup(state, { place = PLUGIN, ref = "v1-alpha", pauseMs } = {}) {
      writeFileSync(
        env.FAKE_GH_STATE,
        JSON.stringify({ runs: {}, suites: {}, artifacts: {}, ...state, log }),
      );
      cpSync(join(root, "scripts/stack"), join(workspace, place.scripts), { recursive: true });
      let text = runText(place);
      if (pauseMs !== undefined) {
        text = text.replace("latest-run.mjs ", `latest-run.mjs --retry-pause-ms ${pauseMs} `);
      }
      const done = spawnSync("bash", ["-e", "-c", text], {
        cwd: workspace,
        env: { ...env, GWEN_REF: ref },
        encoding: "utf8",
      });
      return { status: done.status, stderr: done.stderr, output: readFileSync(output, "utf8") };
    },
  };
}

/** The step succeeded and gave this run and this commit. */
function assertFound(result, id, sha) {
  assert.equal(result.output, `run-id=${id}\nsha=${sha}\n`, result.stderr);
  assert.equal(result.status, 0, result.stderr);
}

/** The step stopped with exactly this error line and no output. */
function assertStops(result, line) {
  assert.equal(result.status, 1, `${result.output}${result.stderr}`);
  assert.equal(result.stderr.split("\n").includes(line), true, result.stderr);
  assert.equal(result.output, "");
}

function oldList(t, place) {
  const box = sandbox(t);
  const [newest, before] = box.shas;
  const result = box.lookup(
    {
      runs: { [newest]: [[ended(NEW_RUN)]], [before]: [[ended(OLD_RUN)]] },
      artifacts: { [NEW_RUN]: live, [OLD_RUN]: live },
    },
    { place },
  );
  assertFound(result, NEW_RUN, newest);
}

test("old list, plugin-conformance", (t) => oldList(t, PLUGIN));
test("old list, modules job", (t) => oldList(t, MODULES));
test("old list, playground job", (t) => oldList(t, PLAYGROUND));

function newestNotGreen(t, newestRun, state) {
  const box = sandbox(t);
  const [newest, before] = box.shas;
  const result = box.lookup({
    runs: { [newest]: [[newestRun]], [before]: [[ended(NEW_RUN)]] },
    artifacts: { [NEW_RUN]: live, [OLD_RUN]: live },
  });
  assertFound(result, NEW_RUN, before);
  const told = result.stderr.split("\n").find((line) => line.includes(newest)) ?? "";
  assert.equal(told.includes(before) && told.includes(state), true, result.stderr);
}

test("newest run in progress", (t) =>
  newestNotGreen(t, { id: OTHER_RUN, status: "in_progress", conclusion: null }, "in_progress"));
test("newest run red", (t) => newestNotGreen(t, ended(OTHER_RUN, "failure"), "failure"));

test("commits with no run are skipped", (t) => {
  const box = sandbox(t);
  const [newest, , pushed] = box.shas;
  const result = box.lookup({
    runs: { [pushed]: [[ended(NEW_RUN)]] },
    suites: { [newest]: ["claude"] },
    artifacts: { [NEW_RUN]: live, [OLD_RUN]: live },
  });
  assertFound(result, NEW_RUN, pushed);
});

test("run found on retry", (t) => {
  const box = sandbox(t);
  const [newest, before] = box.shas;
  const result = box.lookup(
    {
      runs: { [newest]: [[], [], [ended(NEW_RUN)]], [before]: [[ended(OTHER_RUN)]] },
      suites: { [newest]: ["github-actions"] },
      artifacts: { [NEW_RUN]: live, [OTHER_RUN]: live, [OLD_RUN]: live },
    },
    { pauseMs: 0 },
  );
  assertFound(result, NEW_RUN, newest);
  assert.equal(box.asked(newest), 3);
});

test("old answer stops", (t) => {
  const box = sandbox(t);
  const [newest, before] = box.shas;
  const result = box.lookup(
    {
      runs: { [before]: [[ended(OTHER_RUN)]] },
      suites: { [newest]: ["claude", "github-actions"] },
      artifacts: { [OTHER_RUN]: live, [OLD_RUN]: live },
    },
    { pauseMs: 0 },
  );
  assertStops(
    result,
    `::error::old answer of GitHub: no push run of ci.yml for ${newest}`,
  );
  assert.equal(box.asked(newest), 3);
});

/** 61 commits, one green push run on the commit at `place` (1 is the newest). */
function greenAt(t, place) {
  const box = sandbox(t, 61);
  const sha = box.shas[place - 1];
  const result = box.lookup({
    runs: { [sha]: [[ended(NEW_RUN)]] },
    artifacts: { [NEW_RUN]: live, [OLD_RUN]: live },
  });
  return { result, sha };
}

test("green on the 60th is found", (t) => {
  const { result, sha } = greenAt(t, 60);
  assertFound(result, NEW_RUN, sha);
});

test("green on the 61st stops", (t) => {
  assertStops(greenAt(t, 61).result, NO_GREEN);
});

/** The newest green run has these artifacts; an older green run has a live one. */
function deadArtifact(t, artifacts) {
  const box = sandbox(t);
  const [newest, before] = box.shas;
  const result = box.lookup({
    runs: { [newest]: [[ended(NEW_RUN)]], [before]: [[ended(OTHER_RUN)]] },
    artifacts: { [NEW_RUN]: artifacts, [OTHER_RUN]: live, [OLD_RUN]: live },
  });
  assertStops(
    result,
    `::error::run ${NEW_RUN} has no live stack-tarballs: it is kept 7 days, rerun ci.yml on v1-alpha`,
  );
}

test("expired artifact stops", (t) =>
  deadArtifact(t, [{ name: "stack-tarballs", expired: true }]));
test("absent artifact stops", (t) => deadArtifact(t, []));

test("failing gh stops", (t) => {
  const box = sandbox(t);
  const result = box.lookup({ fail: "HTTP 502: Bad Gateway" });
  assert.match(result.stderr, /^::error::.*HTTP 502: Bad Gateway/m);
  assert.equal(result.status, 1);
  assert.equal(result.output, "");
});

test("failing git stops", (t) => {
  const box = sandbox(t);
  const result = box.lookup({ artifacts: { [OLD_RUN]: live } }, { ref: "no-such-branch" });
  assert.match(result.stderr, /^::error::.*couldn't find remote ref refs\/heads\/no-such-branch/m);
  assert.equal(result.status, 1);
  assert.equal(result.output, "");
});

test("gwen commit printed", (t) => {
  const box = sandbox(t);
  const [newest] = box.shas;
  const result = box.lookup({
    runs: { [newest]: [[ended(NEW_RUN)]] },
    artifacts: { [NEW_RUN]: live, [OLD_RUN]: live },
  });
  assert.equal(
    result.stderr.includes(`gwen commit ${newest} (v1-alpha), run ${NEW_RUN}`),
    true,
    result.stderr,
  );
  // The temporary repository of the script is gone.
  assert.deepEqual(readdirSync(box.temp), []);
});

test("no gh run list", () => {
  const folder = join(root, ".github/workflows");
  const users = readdirSync(folder).filter((name) =>
    readFileSync(join(folder, name), "utf8").includes("gh run list"),
  );
  assert.deepEqual(users, []);
});

test("docs name the old answer", () => {
  for (const [file, bullet, heading] of [
    ["docs/kit/plugin-conformance.md", "- With `stack: true`", "### No live stack tarballs"],
    [
      "docs/fr/kit/plugin-conformance.md",
      "- Avec `stack: true`",
      "### Aucun tarball de stack disponible",
    ],
  ]) {
    const text = readFileSync(join(root, file), "utf8");
    const step = text.split("\n").find((line) => line.startsWith(bullet)) ?? "";
    const help = text.split(`${heading}\n`)[1]?.split("\n#")[0] ?? "";
    for (const part of [step, help]) {
      assert.equal(part.includes("old answer of GitHub") && part.includes("60"), true, file);
    }
  }
});
