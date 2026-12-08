import { spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rangesScript = path.join(repoRoot, "packages/schema/scripts/generate-framework-ranges.mjs");
const entriesScript = path.join(
  repoRoot,
  "packages/plugin-conformance/scripts/generate-framework-entries.mjs",
);
const rangesRel = "packages/schema/src/framework-ranges.generated.ts";
const entriesRel = "packages/plugin-conformance/src/framework-entries.generated.ts";
const writeLine = "node scripts/generated-files.mjs --write";
const mark = /^(\/\/|#|<!--)\s*@generated\b/;
function gitEnv() {
  /** @type {Record<string, string | undefined>} */
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("GIT_")) continue;
    env[key] = value;
  }
  return env;
}
function errorCode(error) {
  return typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
}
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
  let fd;
  try {
    fd = openSync(file, "r");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return "";
    throw error;
  }
  try {
    const buf = Buffer.alloc(256);
    const count = readSync(fd, buf, 0, 256, 0);
    const text = buf.subarray(0, count).toString("utf8");
    const newline = text.indexOf("\n");
    const line = newline === -1 ? text : text.slice(0, newline);
    return line.endsWith("\r") ? line.slice(0, -1) : line;
  } finally {
    closeSync(fd);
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
  if (name === "ranges") {
    const out = path.join(root, rangesRel);
    return { script: rangesScript, out, args: ["--root", root, "--out", out] };
  }
  const out = path.join(root, entriesRel);
  return {
    script: entriesScript,
    out,
    args: ["--packages", path.join(root, "packages"), "--out", out],
  };
}
function runNode(script, args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
}
function checkOne(spec) {
  const result = runNode(spec.script, ["--stdout", ...spec.args]);
  if ((result.status ?? 1) !== 0) {
    process.stderr.write(result.stderr ?? "");
    return false;
  }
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
  const result = runNode(spec.script, spec.args);
  if ((result.status ?? 1) !== 0) {
    process.stderr.write(result.stderr ?? "");
    return false;
  }
  return true;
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
  if (options.only !== "" && options.only !== "ranges" && options.only !== "entries") {
    throw new Error("--only needs ranges or entries");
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
  const names = options.only === "" ? ["ranges", "entries"] : [options.only];
  for (const name of names) {
    const spec = writer(options.root, name);
    const ok = options.write ? writeOne(spec) : checkOne(spec);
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
