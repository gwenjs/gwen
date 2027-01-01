#!/usr/bin/env node
/**
 * The registry entry of a plugin (gwenjs/modules, branch integration/hooks) against the `gwen` field of
 * its package.json, said in the pull request of the plugin (gwen#2364). The rule is contractDiffs of
 * scripts/contract.mjs of that repository: there is no copy of it here.
 * An error, exit 1, only for a field that this pull request changes. Every other outcome is exit 0.
 *
 * node registry-entry.mjs [--dir <d>] [--modules <url>] [--timeout <ms>]
 */

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { cleanGitEnv } from "./version.mjs";

const MODULES = "https://github.com/gwenjs/modules";
const BRANCH = "integration/hooks";
const PAUSE_MS = 3000;

/** @param {string} text The data of a workflow command, or a plain line of the log. */
function escapeData(text) {
  return text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

/** @param {string} text */
function escapeProperty(text) {
  return escapeData(text).replaceAll(":", "%3A").replaceAll(",", "%2C");
}

/**
 * @param {"error" | "warning"} level
 * @param {string} message
 * @param {{ file: string, line: number }} [at]
 */
function annotate(level, message, at) {
  const where = at ? ` file=${escapeProperty(at.file)},line=${at.line}` : "";
  console.log(`::${level}${where}::${escapeData(message)}`);
  if (level === "error") process.exitCode = 1;
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `${message}\n\n`);
}

/**
 * @param {string[]} args
 * @param {number} timeout
 * @returns {string} stdout
 */
function git(args, timeout) {
  const done = spawnSync("git", args, {
    encoding: "utf8",
    env: cleanGitEnv(),
    timeout,
    killSignal: "SIGKILL",
  });
  if (done.status === 0) return done.stdout;
  if (done.error && "code" in done.error && done.error.code === "ETIMEDOUT") {
    throw new Error(`no answer after ${timeout} ms`);
  }
  throw new Error(done.stderr?.trim().split("\n").at(-1) || done.error?.message || "git failed");
}

/**
 * The committed package.json: the stack harness rewrites the one of the working tree.
 * @param {string} dir
 * @param {number} timeout
 */
function committed(dir, timeout) {
  const prefix = git(["-C", dir, "rev-parse", "--show-prefix"], timeout).replace(/\n$/, "");
  const file = `${prefix}package.json`;
  const text = git(["-C", dir, "show", `HEAD:${file}`], timeout);
  const { name, gwen } = JSON.parse(text);
  if (typeof name !== "string" || name === "") throw new Error("it has no name");
  return { file, text, name, gwen };
}

/** @param {string} text A JSON text that parses. @returns {number} The line of its "gwen" key, or 1. */
function gwenLine(text) {
  let depth = 0;
  let found = 0;
  for (const match of text.matchAll(/("[^"\\]*(?:\\.[^"\\]*)*")(\s*:)?|[{}[\]]/g)) {
    const [token, string, colon] = match;
    if (token === "{" || token === "[") depth += 1;
    else if (token === "}" || token === "]") depth -= 1;
    else if (depth === 1 && colon && JSON.parse(string) === "gwen") found = match.index;
  }
  return text.slice(0, found).split("\n").length;
}

/**
 * @param {string} url
 * @param {string} temp
 * @param {number} timeout
 * @returns {Promise<string>} The directory of the clone. Two tries.
 */
async function clone(url, temp, timeout) {
  const args = ["clone", "--quiet", "--depth", "1", "--branch", BRANCH, "--", url];
  const first = path.join(temp, "first");
  try {
    git([...args, first], timeout);
    return first;
  } catch {
    await sleep(PAUSE_MS);
    const second = path.join(temp, "second");
    git([...args, second], timeout);
    return second;
  }
}

/**
 * The entry of a package in registry.json, then in pending.json, which may be absent.
 * @param {string} dir
 * @param {string} name
 */
function findEntry(dir, name) {
  for (const file of ["registry.json", "pending.json"]) {
    if (file === "pending.json" && !existsSync(path.join(dir, file))) break;
    const { modules } = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
    if (!Array.isArray(modules)) throw new Error(`${file} has no "modules" array`);
    const entry = modules.find((candidate) => candidate?.npm === name);
    if (entry) return { file, entry };
  }
  return undefined;
}

/**
 * contractDiffs of the clone, with the shape of its result checked.
 * @param {string} dir
 */
async function contract(dir) {
  const url = pathToFileURL(path.join(dir, "scripts/contract.mjs"));
  const { contractDiffs } = await import(url.href);
  return (entry, gwen) => {
    const diffs = contractDiffs(entry, gwen);
    const texts = (diff) => [diff?.key, diff?.published, diff?.declared];
    if (!Array.isArray(diffs) || diffs.flatMap(texts).some((text) => typeof text !== "string")) {
      throw new Error("the result of contractDiffs has another shape");
    }
    return diffs;
  };
}

/**
 * The `gwen` field of the first parent of the merge commit, {} for a new package.
 * @param {string} dir
 * @param {string} sha
 * @param {string} file
 * @param {number} timeout
 */
function parentGwen(dir, sha, file, timeout) {
  const run = (...args) => git(["-C", dir, ...args], timeout);
  run("fetch", "--quiet", "--no-tags", "--depth", "2", "origin", sha);
  if (run("ls-tree", "--full-tree", "--name-only", "HEAD^1", "--", file) === "") return {};
  return JSON.parse(run("show", `HEAD^1:${file}`)).gwen ?? {};
}

/**
 * The parent side of this pull request, or why it is unknown: then every gap is a warning.
 * @param {string} dir
 * @param {string} file
 * @param {number} timeout
 * @returns {{ gwen: unknown } | { why: string }}
 */
function before(dir, file, timeout) {
  if (process.env.GITHUB_EVENT_NAME !== "pull_request") {
    return { why: "this run is not of a pull request" };
  }
  const sha = process.env.GITHUB_SHA;
  if (!sha || git(["-C", dir, "rev-parse", "HEAD"], timeout).trim() !== sha) {
    return { why: "the checked-out commit is not the merge commit of this run" };
  }
  try {
    return { gwen: parentGwen(dir, sha, file, timeout) };
  } catch (error) {
    return {
      why: `the parent commit could not be read (${error.message}), so it is unknown whether this pull request changes this field`,
    };
  }
}

/**
 * @param {string} temp
 * @param {ReturnType<typeof committed>} head
 * @param {{ dir: string, url: string, timeout: number }} options
 */
async function compare(temp, head, { dir, url, timeout }) {
  const { name } = head;
  let modules;
  try {
    modules = await clone(url, temp, timeout);
  } catch (error) {
    annotate(
      "warning",
      `${name}: not compared, gwenjs/modules could not be read from GitHub: ${error.message}`,
    );
    return;
  }
  const found = findEntry(modules, name);
  if (!found) {
    console.log(
      escapeData(`registry entry: ${name}: no entry in gwenjs/modules, nothing to compare.`),
    );
    return;
  }
  const { file, entry } = found;
  const diffsOf = await contract(modules);
  const diffs = diffsOf(entry, head.gwen);
  if (diffs.length === 0) {
    console.log(escapeData(`registry entry: ${name}: equal to its entry in ${file}.`));
    return;
  }
  const parent = before(dir, head.file, timeout);
  const changed = "why" in parent ? [] : diffsOf(parent.gwen, head.gwen).map((diff) => diff.key);
  const at = { file: head.file, line: gwenLine(head.text) };
  for (const { key, published, declared } of diffs) {
    const gap = `${name}: gwen.${key} is ${published}, ${file} says ${declared}. First open a pull request on the branch ${BRANCH} of ${MODULES} that writes the new value in the entry of ${name} in ${file}; once it is merged, run this job again.`;
    if (changed.includes(key)) annotate("error", gap, at);
    else {
      const why = "why" in parent ? parent.why : "this pull request does not change this field";
      annotate("warning", `${gap} Only a warning: ${why}.`, at);
    }
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      dir: { type: "string", default: "." },
      modules: { type: "string", default: MODULES },
      timeout: { type: "string", default: "30000" },
    },
  });
  const timeout = Number(values.timeout);
  if (!Number.isInteger(timeout) || timeout <= 0) {
    throw new Error("--timeout takes a number of milliseconds");
  }
  let head;
  try {
    head = committed(values.dir, timeout);
  } catch (error) {
    annotate(
      "warning",
      `registry entry: not compared, the committed package.json could not be read: ${error.message}`,
    );
    return;
  }
  const temp = mkdtempSync(path.join(tmpdir(), "gwen-registry-entry-"));
  try {
    await compare(temp, head, { dir: values.dir, url: values.modules, timeout });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  annotate(
    "warning",
    `registry entry: not compared: ${error.message}. This is a mistake of GWEN, not of your plugin: tell it at https://github.com/gwenjs/gwen/issues.`,
  );
});
