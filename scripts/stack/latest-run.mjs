#!/usr/bin/env node
/**
 * The run of ci.yml that holds the stack tarballs: the newest green push run on a branch of gwenjs/gwen.
 * A list of runs from GitHub can be old (#2033). So the commits come from git, and each run is asked by commit.
 * stdout holds only `run-id=<id>` and `sha=<40 hex>`, for $GITHUB_OUTPUT. Everything else goes to stderr.
 *
 * node latest-run.mjs --branch <branch> [--retry-pause-ms <n>]
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const REPOSITORY = "gwenjs/gwen";
const COMMITS = 60;
const TRIES = 3;

/**
 * @param {string} command
 * @param {string[]} args
 * @returns {string} stdout
 */
function run(command, args) {
  const done = spawnSync(command, args, {
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (done.status !== 0) {
    const reason = done.error?.message ?? (done.stderr.trim() || `exit ${done.status}`);
    throw new Error(`${command} failed: ${reason}`);
  }
  return done.stdout;
}

/** @param {string} endpoint Under repos/gwenjs/gwen/. */
function api(endpoint) {
  return JSON.parse(run("gh", ["api", `repos/${REPOSITORY}/${endpoint}`]));
}

/**
 * The last commits of the branch on its first-parent line, newest first.
 * @param {string} branch
 * @returns {string[]}
 */
function commits(branch) {
  const dir = mkdtempSync(path.join(tmpdir(), "gwen-latest-run-"));
  const git = (...args) => run("git", [`--git-dir=${dir}`, ...args]);
  try {
    git("init", "--quiet", "--bare");
    const url = `https://github.com/${REPOSITORY}`;
    const depth = `--depth=${COMMITS}`;
    git("fetch", "--quiet", depth, "--filter=tree:0", url, `refs/heads/${branch}`);
    const list = git(
      "log",
      "--first-parent",
      `--max-count=${COMMITS}`,
      "--format=%H",
      "FETCH_HEAD",
    );
    return list.trim().split("\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The push runs of ci.yml on a commit. None when the commit was not the head of a push.
 * @param {string} sha
 * @param {number} pauseMs
 */
async function pushRuns(sha, pauseMs) {
  const ask = () => api(`actions/workflows/ci.yml/runs?head_sha=${sha}&event=push`).workflow_runs;
  let runs = ask();
  if (runs.length > 0) return runs;
  // A push has a run on its last commit only. No GitHub Actions suite means no push.
  const { check_suites: suites } = api(`commits/${sha}/check-suites?per_page=100`);
  if (!suites.some((suite) => suite.app.slug === "github-actions")) return runs;
  for (let tried = 1; tried < TRIES && runs.length === 0; tried += 1) {
    await sleep(pauseMs);
    runs = ask();
  }
  if (runs.length === 0) {
    throw new Error(`old answer of GitHub: no push run of ci.yml for ${sha}`);
  }
  return runs;
}

/**
 * @param {string} branch
 * @param {number} pauseMs
 * @returns {Promise<{ id: number, sha: string }>}
 */
async function newestGreen(branch, pauseMs) {
  /** @type {{ sha: string, state: string } | undefined} */
  let newer;
  for (const sha of commits(branch)) {
    const runs = await pushRuns(sha, pauseMs);
    const green = runs.find((r) => r.status === "completed" && r.conclusion === "success");
    if (green) {
      if (newer) {
        console.error(`newest run: commit ${newer.sha} is ${newer.state}, so take commit ${sha}`);
      }
      return { id: green.id, sha };
    }
    const [last] = runs;
    if (last) newer ??= { sha, state: last.conclusion ?? last.status };
  }
  throw new Error(`no green push run of ci.yml on ${branch} in ${REPOSITORY}`);
}

async function main() {
  const { values } = parseArgs({
    options: { branch: { type: "string" }, "retry-pause-ms": { type: "string", default: "5000" } },
  });
  const branch = values.branch;
  const pauseMs = Number(values["retry-pause-ms"]);
  if (!branch) throw new Error("--branch <branch> is required");
  if (!Number.isInteger(pauseMs) || pauseMs < 0) {
    throw new Error("--retry-pause-ms takes a number of milliseconds");
  }
  const { id, sha } = await newestGreen(branch, pauseMs);
  console.error(`gwen commit ${sha} (${branch}), run ${id}`);
  // The run is chosen by its commit: an artifact that is gone never sends us to an older run.
  const { artifacts } = api(`actions/runs/${id}/artifacts?name=stack-tarballs`);
  if (!artifacts.some((a) => a.name === "stack-tarballs" && a.expired === false)) {
    throw new Error(
      `run ${id} has no live stack-tarballs: it is kept 7 days, rerun ci.yml on ${branch}`,
    );
  }
  process.stdout.write(`run-id=${id}\nsha=${sha}\n`);
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`::error::${message.replaceAll("\n", " ")}`);
  process.exitCode = 1;
}
