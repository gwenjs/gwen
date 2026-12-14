#!/usr/bin/env node
/**
 * Compare the `.wasm` files of two build trees byte for byte.
 * Run: node scripts/wasm-repro.mjs <tree a> <tree b>
 *
 * Only `*.wasm` are compared. Other files (toolchain.json carries zlib-dependent
 * sizes) can differ between two Node versions without failing the job.
 * Exit 0: identical. Exit 1: a diff, a file in one tree only, an empty tree
 * or a path that does not exist. A diff is never weakened.
 */

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/**
 * Relative paths (posix separators) of every `.wasm` under `dir`.
 * @param {string} dir
 * @param {string} [rel]
 * @returns {string[]}
 */
function listWasm(dir, rel = "") {
  const found = [];
  for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) found.push(...listWasm(dir, child));
    else if (entry.isFile() && entry.name.endsWith(".wasm")) found.push(child);
  }
  return found;
}

/**
 * @param {string} dir
 * @returns {{ error: string } | { files: string[] }}
 */
function readTree(dir) {
  let isDir = false;
  try {
    isDir = statSync(dir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) return { error: `[WASM REPRO] ${dir}: not a directory` };
  const files = listWasm(dir);
  if (files.length === 0) return { error: `[WASM REPRO] ${dir}: no .wasm file` };
  return { files };
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {{ ok: boolean, out: string[], err: string[] }}
 */
export function compareTrees(a, b) {
  const out = [];
  const err = [];
  const left = readTree(a);
  const right = readTree(b);
  if ("error" in left) err.push(left.error);
  if ("error" in right) err.push(right.error);
  if ("error" in left || "error" in right) return { ok: false, out, err };
  const inA = new Set(left.files);
  const inB = new Set(right.files);
  let ok = true;
  for (const rel of [...new Set([...inA, ...inB])].sort()) {
    if (!inB.has(rel)) {
      err.push(`[WASM REPRO] ${rel}: missing in ${b}`);
      ok = false;
    } else if (!inA.has(rel)) {
      err.push(`[WASM REPRO] ${rel}: missing in ${a}`);
      ok = false;
    } else {
      const hashA = sha256(join(a, rel));
      const hashB = sha256(join(b, rel));
      if (hashA === hashB) {
        out.push(`[WASM REPRO] ${rel}: ${hashA}`);
      } else {
        out.push(`[WASM REPRO] ${rel}: ${hashA} ≠ ${hashB}`);
        ok = false;
      }
    }
  }
  return { ok, out, err };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [a, b, ...rest] = process.argv.slice(2);
  if (a === undefined || b === undefined || rest.length > 0) {
    console.error("usage: node scripts/wasm-repro.mjs <tree a> <tree b>");
    process.exit(1);
  }
  const result = compareTrees(a, b);
  for (const line of result.out) console.log(line);
  for (const line of result.err) console.error(line);
  process.exit(result.ok ? 0 : 1);
}
