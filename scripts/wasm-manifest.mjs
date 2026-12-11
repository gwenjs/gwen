#!/usr/bin/env node
/**
 * node scripts/wasm-manifest.mjs [--root <dir>]
 *
 * Cross-checks the `builds` key of wasm-size.json with the rest of the repo, from
 * committed files only (no build, no dependency). One stderr line per finding, the
 * manifest rows first, then the size rows (`variants`, then `reportOnly`); exit 1
 * on any finding:
 * - a row with no size row of its name;
 * - a `dev` row with no `<name>-dev` size row;
 * - a `factory` row with no `<name>-factory` size row;
 * - a `lock` row with no scripts/wasm-interface/<name>.lock.json;
 * - a size row that no manifest row explains (`<x>-factory` needs a row `x` with
 *   `factory`, `<x>-dev` a row `x` with `dev`).
 * Also exports `readBuilds`, the one JS reader of `builds`.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** @typedef {{ name: string, dev: boolean, factory: boolean, lock: boolean }} BuildRow */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {string} root @returns {Record<string, unknown>} */
function readManifest(root) {
  const parsed = JSON.parse(readFileSync(path.join(root, "wasm-size.json"), "utf8"));
  if (!isRecord(parsed)) throw new Error("[wasm-manifest] wasm-size.json is not an object");
  return parsed;
}

/**
 * The rows of `builds`, in manifest order. Throws naming `builds` on a wrong shape.
 * @param {string} root
 * @returns {BuildRow[]}
 */
export function readBuilds(root) {
  const builds = readManifest(root).builds;
  if (!Array.isArray(builds)) {
    throw new Error("[wasm-manifest] the key builds is missing or is not a list");
  }
  /** @type {BuildRow[]} */
  const rows = [];
  builds.forEach((entry, index) => {
    const label = `[wasm-manifest] builds[${index}]`;
    if (!isRecord(entry)) throw new Error(`${label} is not an object`);
    const { name, dev, factory, lock } = entry;
    if (typeof name !== "string" || name === "") {
      throw new Error(`${label}: name must be a non-empty string`);
    }
    if (typeof dev !== "boolean" || typeof factory !== "boolean" || typeof lock !== "boolean") {
      throw new Error(`${label} (${name}): dev, factory and lock must be true or false`);
    }
    rows.push({ name, dev, factory, lock });
  });
  return rows;
}

/** @param {string} root @returns {string[]} the keys of `variants`, then of `reportOnly` */
function sizeKeys(root) {
  const manifest = readManifest(root);
  return ["variants", "reportOnly"].flatMap((section) => {
    const rows = manifest[section];
    return isRecord(rows) ? Object.keys(rows) : [];
  });
}

/**
 * @param {string} root
 * @returns {string[]} one line per finding
 */
export function findings(root) {
  const rows = readBuilds(root);
  const keys = sizeKeys(root);
  /** @param {string} name @param {string} kind @param {string} file */
  const line = (name, kind, file) => `[wasm-manifest] ${name}: missing ${kind}, edit ${file}`;
  /** @type {string[]} */
  const out = [];
  for (const row of rows) {
    if (!keys.includes(row.name)) out.push(line(row.name, "size-row", "wasm-size.json"));
    if (row.dev && !keys.includes(`${row.name}-dev`)) {
      out.push(line(`${row.name}-dev`, "size-row", "wasm-size.json"));
    }
    if (row.factory && !keys.includes(`${row.name}-factory`)) {
      out.push(line(row.name, "factory-size-row", "wasm-size.json"));
    }
    const lockRel = `scripts/wasm-interface/${row.name}.lock.json`;
    if (row.lock && !existsSync(path.join(root, lockRel))) {
      out.push(line(row.name, "lock-file", lockRel));
    }
  }
  for (const key of keys) {
    const explained = rows.some(
      (row) =>
        row.name === key ||
        (row.factory && `${row.name}-factory` === key) ||
        (row.dev && `${row.name}-dev` === key),
    );
    if (!explained) out.push(line(key, "manifest-row", "wasm-size.json"));
  }
  return out;
}

/** @param {string[]} argv */
function parseRoot(argv) {
  if (argv.length === 0) return ROOT;
  const next = argv[1];
  if (argv.length !== 2 || argv[0] !== "--root" || !next) {
    throw new Error("[wasm-manifest] usage: node scripts/wasm-manifest.mjs [--root <dir>]");
  }
  return path.resolve(next);
}

function main() {
  try {
    const lines = findings(parseRoot(process.argv.slice(2)));
    if (lines.length === 0) return;
    process.stderr.write(lines.map((line) => `${line}\n`).join(""));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  }
  process.exit(1);
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) main();
