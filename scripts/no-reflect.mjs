import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

// The word is split so that this file holds none of the words it looks for.
const BANNED = "Ref" + "lect";
const EXTENSIONS = new Set([".ts", ".mts", ".cts", ".tsx", ".js", ".mjs", ".cjs"]);
const SKIPPED_SEGMENTS = new Set(["dist", "node_modules"]);
const GENERATED_GLUE = "scripts/fixtures/wasm-factory/";

/**
 * @param {string} file repo-relative path with `/` separators
 * @returns {boolean}
 */
function isScanned(file) {
  if (!EXTENSIONS.has(path.posix.extname(file))) return false;
  if (file.startsWith(GENERATED_GLUE)) return false;
  return !file.split("/").some((segment) => SKIPPED_SEGMENTS.has(segment));
}

/**
 * @param {ts.Node} node
 * @returns {boolean}
 */
function isDescriptorCall(node) {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "getOwnPropertyDescriptor" &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "Object"
  );
}

/**
 * The 1-based lines that hold the banned global or a descriptor `.value` read.
 * The AST ignores strings and comments.
 * @param {string} source
 * @param {string} name
 * @returns {number[]}
 */
export function findLines(source, name) {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  const lines = [];
  const add = (node) =>
    lines.push(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1);
  const visit = (node) => {
    if (
      ts.isIdentifier(node) &&
      node.text === BANNED &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
    ) {
      add(node);
    } else if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === "value" &&
      isDescriptorCall(node.expression)
    ) {
      add(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
function trackedFiles(root) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  const result = spawnSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
    env,
    maxBuffer: 1 << 28,
  });
  if (result.error || (result.status ?? 1) !== 0)
    throw new Error(`git ls-files failed: ${result.error?.message ?? result.stderr}`);
  return result.stdout.split("\0").filter((file) => file !== "" && isScanned(file));
}

/**
 * @param {string} root
 * @returns {string[]} one `file:line` row per hit
 */
export function scan(root) {
  const rows = [];
  for (const file of trackedFiles(root)) {
    let source;
    try {
      source = readFileSync(path.join(root, file), "utf8");
    } catch {
      continue;
    }
    for (const line of findLines(source, file)) rows.push(`${file}:${line}`);
  }
  return rows;
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  const args = process.argv.slice(2);
  if (!args.includes("--check")) {
    console.error("usage: node scripts/no-reflect.mjs --check [--root DIR]");
    process.exit(2);
  }
  const at = args.indexOf("--root");
  const root = at >= 0 && args[at + 1] !== undefined ? path.resolve(args[at + 1]) : process.cwd();
  const rows = scan(root);
  for (const row of rows) console.error(`${row}: banned global or descriptor value read`);
  process.exit(rows.length === 0 ? 0 : 1);
}
