import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rangesScript = path.join(repoRoot, "packages/schema/scripts/generate-framework-ranges.mjs");
const entriesScript = path.join(
  repoRoot,
  "packages/plugin-conformance/scripts/generate-framework-entries.mjs",
);
const variantScript = path.join(repoRoot, "scripts/core-variant.mjs");
const variantRel = "packages/vite/src/core-variant.generated.ts";
const errorsScript = path.join(repoRoot, "scripts/errors-table.mjs");
const readmeScript = path.join(repoRoot, "scripts/readme-exports.mjs");
const rangesRel = "packages/schema/src/framework-ranges.generated.ts";
const entriesRel = "packages/plugin-conformance/src/framework-entries.generated.ts";
const writeLine = "node scripts/generated-files.mjs --write";
export const mark = /^(\/\/|#|<!--)\s*@generated\b/;

/** @param {Record<string, string | undefined>} [extra] */
export function gitEnv(extra = {}) {
  /** @type {Record<string, string | undefined>} */
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_")) env[key] = value;
  }
  return { ...env, ...extra };
}

function errorCode(error) {
  return typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
}

/**
 * Paths in `paths` that carry the git attribute `generated`.
 * @param {string} root
 * @param {readonly string[]} paths
 * @returns {string[]}
 */
export function generatedPaths(root, paths) {
  const list = [];
  for (const item of paths) {
    const norm = String(item).split("\\").join("/");
    if (norm !== "") list.push(norm);
  }
  if (list.length === 0) return [];
  const result = spawnSync("git", ["check-attr", "--stdin", "-z", "generated"], {
    cwd: root,
    input: Buffer.from(`${list.join("\0")}\0`),
    encoding: "buffer",
    env: gitEnv(),
  });
  if ((result.status ?? 1) !== 0) {
    throw new Error((result.stderr?.toString("utf8") || "git check-attr failed").trim());
  }
  const parts = result.stdout.toString("utf8").split("\0");
  const listed = new Set();
  for (let index = 0; index + 2 < parts.length; index += 3) {
    if (parts[index + 1] === "generated" && parts[index + 2] === "set")
      listed.add(parts[index] ?? "");
  }
  return list.filter((item) => listed.has(item));
}

function tracked(root) {
  const result = spawnSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "buffer",
    env: gitEnv(),
  });
  if ((result.status ?? 1) !== 0) {
    throw new Error((result.stderr?.toString("utf8") || "git ls-files failed").trim());
  }
  return result.stdout
    .toString("utf8")
    .split("\0")
    .filter((item) => item !== "");
}

function firstLine(file) {
  try {
    const text = readFileSync(file, "utf8");
    const newline = text.indexOf("\n");
    const line = newline === -1 ? text : text.slice(0, newline);
    return line.endsWith("\r") ? line.slice(0, -1) : line;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return "";
    throw error;
  }
}

function markErrors(root) {
  const files = tracked(root);
  const listed = new Set(generatedPaths(root, files));
  /** @type {string[]} */
  const errors = [];
  for (const file of files) {
    const marked = mark.test(firstLine(path.join(root, file)));
    if (listed.has(file) && !file.endsWith(".json") && !marked) errors.push(file);
    if (!listed.has(file) && marked) errors.push(file);
  }
  return errors;
}

function writer(root, name) {
  if (name === "errors") return { errors: true, script: errorsScript, args: ["--root", root] };
  if (name === "readme") return { errors: true, script: readmeScript, args: ["--root", root] };
  if (name === "ranges") {
    const out = path.join(root, rangesRel);
    return { script: rangesScript, out, args: ["--root", root, "--out", out] };
  }
  if (name === "variants") {
    const out = path.join(root, variantRel);
    return { script: variantScript, out, args: ["--root", root, "--out", out] };
  }
  const out = path.join(root, entriesRel);
  return {
    script: entriesScript,
    out,
    args: ["--packages", path.join(root, "packages"), "--out", out],
  };
}

function runNode(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  if ((result.status ?? 1) !== 0) process.stderr.write(result.stderr ?? "");
  return result;
}

function checkOne(spec) {
  const result = runNode(spec.script, ["--stdout", ...spec.args]);
  if ((result.status ?? 1) !== 0) return false;
  let current;
  try {
    current = readFileSync(spec.out, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") current = undefined;
    else throw error;
  }
  if (current !== result.stdout) {
    process.stderr.write(`${spec.out} is out of date: run "${writeLine}"\n`);
    return false;
  }
  return true;
}

function writeOne(spec) {
  return (runNode(spec.script, spec.args).status ?? 1) === 0;
}

function runErrors(spec, mode) {
  const result = runNode(spec.script, [mode, ...spec.args]);
  if ((result.status ?? 1) === 0) return true;
  let parsed;
  try {
    parsed = JSON.parse(result.stdout ?? "");
  } catch {
    return false;
  }
  const findings = Array.isArray(parsed.findings) ? parsed.findings : [];
  for (const finding of findings) {
    if (typeof finding.subject === "string" && typeof finding.command === "string") {
      process.stderr.write(`${finding.subject} is out of date: run "${finding.command}"\n`);
    }
  }
  return false;
}

function parseArgs(argv) {
  const options = { marks: false, check: false, write: false, root: repoRoot, only: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--marks") options.marks = true;
    else if (argument === "--check") options.check = true;
    else if (argument === "--write") options.write = true;
    else if (argument === "--root" || argument === "--only") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--"))
        throw new Error(`${argument} needs a value`);
      if (argument === "--root") options.root = path.resolve(value);
      else options.only = value;
      index += 1;
    } else throw new Error(`unknown argument ${argument}`);
  }
  const modes = [options.marks, options.check, options.write].filter(Boolean).length;
  if (modes !== 1) throw new Error("pass one of --marks, --check, --write");
  if (
    options.only !== "" &&
    options.only !== "ranges" &&
    options.only !== "entries" &&
    options.only !== "errors" &&
    options.only !== "readme" &&
    options.only !== "variants"
  ) {
    throw new Error("--only needs ranges, entries, errors, readme or variants");
  }
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.marks) {
    const errors = markErrors(options.root);
    if (errors.length > 0) {
      process.stderr.write(`${errors.join("\n")}\n`);
      process.exit(1);
    }
    return;
  }
  const names =
    options.only === "" ? ["errors", "ranges", "entries", "readme", "variants"] : [options.only];
  for (const name of names) {
    const spec = writer(options.root, name);
    const ok = spec.errors
      ? runErrors(spec, options.write ? "--write" : "--check")
      : options.write
        ? writeOne(spec)
        : checkOne(spec);
    if (!ok) process.exit(1);
  }
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
