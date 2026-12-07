#!/usr/bin/env node
/**
 * Pack a second stamp one minute after the earlier one, publish both, install a
 * fixture that pins vite to the earlier stamp and physics2d to the later, then
 * count copies.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { packFramework } from "./pack.mjs";
import { installSatellite, publishTarballs, withRegistry } from "./registry.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * @param {string[]} argv
 * @returns {{ earlier: string, out: string }}
 */
function parseArgs(argv) {
  /** @type {{ earlier?: string, out?: string }} */
  const parsed = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    if (next === undefined) throw new Error(`STACK:INVALID_ARG: ${arg}`);
    if (arg === "--earlier") parsed.earlier = next;
    else if (arg === "--out") parsed.out = next;
    else throw new Error(`STACK:INVALID_ARG: ${arg}`);
    index += 1;
  }
  if (parsed.earlier === undefined || parsed.out === undefined) {
    throw new Error("STACK:INVALID_ARG: --earlier and --out");
  }
  return { earlier: parsed.earlier, out: parsed.out };
}

/**
 * @param {string} version
 * @returns {string}
 */
function laterStamp(version) {
  const match = /^1\.0\.0-integration\.(\d{14})\.g([0-9a-fA-F]{7})$/.exec(version);
  if (!match || match[1] === undefined || match[2] === undefined) {
    throw new Error(`STACK:INVALID_STAMP: ${version}`);
  }
  const stamp = match[1];
  const date = new Date(
    Date.UTC(
      Number(stamp.slice(0, 4)),
      Number(stamp.slice(4, 6)) - 1,
      Number(stamp.slice(6, 8)),
      Number(stamp.slice(8, 10)),
      Number(stamp.slice(10, 12)),
      Number(stamp.slice(12, 14)) + 60,
    ),
  );
  const pad = (value) => String(value).padStart(2, "0");
  const next = `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
  return `1.0.0-integration.${next}.g${match[2]}`;
}

/**
 * @param {string} out
 * @returns {{ version: string, files: string[] }}
 */
function tarballsOf(out) {
  const manifest = JSON.parse(readFileSync(path.join(out, "stack-manifest.json"), "utf8"));
  const packages = manifest.packages;
  if (!Array.isArray(packages) || typeof manifest.version !== "string") {
    throw new Error(`STACK:INVALID_STAMP: ${out}`);
  }
  return {
    version: manifest.version,
    files: packages.map((pkg) => path.join(out, "tarballs", pkg.file)),
  };
}

/**
 * @param {string} dir
 */
function writeFixture(dir) {
  const generated = readFileSync(
    path.join(repoRoot, "packages/schema/src/framework-ranges.generated.ts"),
    "utf8",
  );
  /** @type {Record<string, string>} */
  const dependencies = {};
  for (const match of generated.matchAll(/"(@gwenjs\/[^"]+)":/g)) {
    const name = match[1];
    if (name !== undefined) dependencies[name] = "0.0.0";
  }
  writeFileSync(
    path.join(dir, "package.json"),
    `${JSON.stringify({ name: "one-copy", version: "0.0.0", private: true, dependencies }, null, 2)}\n`,
  );
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const earlier = tarballsOf(path.resolve(parsed.earlier));
  const later = laterStamp(earlier.version);
  const out = path.resolve(parsed.out);
  packFramework({ root: repoRoot, out, version: later });
  const packed = tarballsOf(out);
  const fixture = mkdtempSync(path.join(tmpdir(), "gwen-one-copy-"));
  try {
    writeFixture(fixture);
    const count = path.join(repoRoot, "scripts/stack/count-copies.mjs");
    await withRegistry({}, async ({ url, npmrc }) => {
      publishTarballs({ url, npmrc, tarballs: earlier.files });
      publishTarballs({ url, npmrc, tarballs: packed.files });
      await installSatellite({
        dir: fixture,
        url,
        version: later,
        earlier: earlier.version,
        command: `node ${JSON.stringify(count)} .`,
      });
    });
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
