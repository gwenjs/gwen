#!/usr/bin/env node
/**
 * node scripts/wasm-interface.mjs --write [--root <dir>]
 *
 * Writes scripts/wasm-interface/<build>.lock.json for light, physics2d and
 * physics3d. Fields: build, wasmBindgen from Cargo.lock, and sorted names,
 * rawExports, imports from gwen_core_factory.js CONTRACT. rustc and wasm-pack
 * must match wasm-size.json. No dependency.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BUILDS = ["light", "physics2d", "physics3d"];

/** @param {string} message @returns {never} */
function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

/** Exact `name = "wasm-bindgen"` package, then its version line. @param {string} lockText */
function readWasmBindgenVersion(lockText) {
  const lines = lockText.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index] !== 'name = "wasm-bindgen"') continue;
    for (let next = index + 1; next < lines.length; next += 1) {
      const version = /^version = "([^"]+)"/.exec(lines[next] ?? "");
      if (version?.[1]) return version[1];
      const row = lines[next] ?? "";
      if (row.startsWith("name = ") || row.startsWith("[[")) break;
    }
  }
  return null;
}

/** @param {unknown} value @returns {string[] | null} */
function stringList(value) {
  if (!Array.isArray(value)) return null;
  /** @type {string[]} */
  const out = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    out.push(item);
  }
  return out;
}

/** @param {unknown} loaded */
function readContract(loaded) {
  if (typeof loaded !== "object" || loaded === null || !("CONTRACT" in loaded)) return null;
  const contract = loaded.CONTRACT;
  if (typeof contract !== "object" || contract === null) return null;
  const names = "names" in contract ? stringList(contract.names) : null;
  const rawExports = "rawExports" in contract ? stringList(contract.rawExports) : null;
  const imports = "imports" in contract ? stringList(contract.imports) : null;
  if (!names || !rawExports || !imports) return null;
  return { names, rawExports, imports };
}

/** @param {string} command */
function observedVersion(command) {
  const result = spawnSync(command, ["--version"], { encoding: "utf8" });
  const line = (result.stdout ?? "").trim().split("\n")[0] ?? "";
  return line.split(/\s+/)[1] ?? "";
}

/** @param {string} root */
function readPins(root) {
  const parsed = JSON.parse(readFileSync(path.join(root, "wasm-size.json"), "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("toolchain" in parsed)) {
    throw new Error("[wasm-interface] wasm-size.json has no toolchain");
  }
  const toolchain = parsed.toolchain;
  if (
    typeof toolchain !== "object" ||
    toolchain === null ||
    !("rust" in toolchain) ||
    !("wasmPack" in toolchain) ||
    typeof toolchain.rust !== "string" ||
    typeof toolchain.wasmPack !== "string"
  ) {
    throw new Error("[wasm-interface] wasm-size.json toolchain is incomplete");
  }
  return { rust: toolchain.rust, wasmPack: toolchain.wasmPack };
}

/** @param {string[]} argv */
function parseArgs(argv) {
  let write = false;
  let root = ROOT;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--write") write = true;
    else if (arg === "--root") {
      const next = argv[index + 1];
      if (!next || next.startsWith("--")) fail("[wasm-interface] --root needs a directory");
      index += 1;
      root = path.resolve(next);
    } else fail(`[wasm-interface] unknown argument ${arg}`);
  }
  if (!write) fail("[wasm-interface] --write is required");
  return root;
}

/** @param {string} root @param {string} build */
async function loadContract(root, build) {
  const rel = `packages/core/wasm/${build}/gwen_core_factory.js`;
  const abs = path.join(root, rel);
  if (!existsSync(abs)) fail(`[wasm-interface] ${rel} missing: run scripts/build-wasm.sh`);
  let loaded;
  try {
    loaded = await import(pathToFileURL(abs).href);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    fail(`[wasm-interface] ${rel} failed to load: ${message}`);
  }
  const contract = readContract(loaded);
  if (!contract) fail(`[wasm-interface] ${rel} has no CONTRACT`);
  return contract;
}

/** @param {string} root */
function lockVersion(root) {
  const lockPath = path.join(root, "Cargo.lock");
  if (!existsSync(lockPath)) fail("[wasm-interface] Cargo.lock missing: run scripts/build-wasm.sh");
  const version = readWasmBindgenVersion(readFileSync(lockPath, "utf8"));
  if (!version) fail("[wasm-interface] Cargo.lock has no wasm-bindgen version");
  return version;
}

/** @param {string} root */
async function writeLocks(root) {
  const pins = readPins(root);
  const foundRust = observedVersion("rustc");
  const foundPack = observedVersion("wasm-pack");
  if (foundRust !== pins.rust || foundPack !== pins.wasmPack) {
    fail(
      `[wasm-interface] --write needs rustc ${pins.rust} and wasm-pack ${pins.wasmPack} (found rustc ${foundRust}, wasm-pack ${foundPack}): the lock is generated with the pinned toolchain, never by hand`,
    );
  }
  /** @type {{ build: string, names: string[], rawExports: string[], imports: string[] }[]} */
  const shapes = [];
  for (const build of BUILDS) shapes.push({ build, ...(await loadContract(root, build)) });
  const wasmBindgen = lockVersion(root);
  const folder = path.join(root, "scripts/wasm-interface");
  mkdirSync(folder, { recursive: true });
  for (const shape of shapes) {
    writeFileSync(
      path.join(folder, `${shape.build}.lock.json`),
      `${JSON.stringify({
        build: shape.build,
        wasmBindgen,
        names: [...shape.names].sort(),
        rawExports: [...shape.rawExports].sort(),
        imports: [...shape.imports].sort(),
      })}\n`,
    );
  }
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
  writeLocks(parseArgs(process.argv.slice(2))).catch((error) => {
    fail(error instanceof Error ? error.message : String(error));
  });
}
