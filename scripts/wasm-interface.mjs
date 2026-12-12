#!/usr/bin/env node
/**
 * node scripts/wasm-interface.mjs --write|--check [--root <dir>]
 *
 * The builds are the rows of `builds` in wasm-size.json with `lock: true`; none
 * is an error. `--check` writes nothing: it rebuilds the nine lock fields of each
 * build and compares them with the lock. The -dev build of a row with `dev: true`
 * is compared on names, rawExports, imports and fallible with the release lock;
 * it may add imports. `--check` also fails on a `<build>.lock.json` of
 * scripts/wasm-interface/ that has no `lock: true` row, one line per file, sorted.
 * `--write` writes scripts/wasm-interface/<build>.lock.json for each. Fields:
 * build, wasmBindgen from Cargo.lock, sorted names, rawExports, imports from
 * gwen_core_factory.js CONTRACT, and sorted js, wasm, dts from the glue, then
 * fallible: the sorted `Class.member` names (constructor and getters too) and
 * bare module functions whose glue body holds `throw takeObject(`, that is the
 * exports that can return a Rust error.
 * rustc and wasm-pack must match wasm-size.json.
 * No dependency.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readBuilds } from "./wasm-manifest.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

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

const USAGE =
  "[wasm-interface] usage: node scripts/wasm-interface.mjs --write|--check [--root <dir>]";

/** @param {string[]} argv @returns {{ mode: "write" | "check", root: string }} */
function parseArgs(argv) {
  let write = false;
  let check = false;
  let root = ROOT;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--write") write = true;
    else if (arg === "--check") check = true;
    else if (arg === "--root") {
      const next = argv[index + 1];
      if (!next || next.startsWith("--")) fail("[wasm-interface] --root needs a directory");
      index += 1;
      root = path.resolve(next);
    } else fail(`[wasm-interface] unknown argument ${arg}`);
  }
  if (write === check) fail(USAGE);
  return { mode: write ? "write" : "check", root };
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

const FREE_FUNCTIONS = new Set(["gwen_abi_fingerprint"]);
const GLUE_RUNTIME = new Set(["Engine", "JsEntityId", "default", "initSync"]);
const VALTYPE = {
  0x7f: "i32",
  0x7e: "i64",
  0x7d: "f32",
  0x7c: "f64",
  0x7b: "v128",
  0x70: "funcref",
  0x6f: "externref",
};

/**
 * @param {string} build
 * @param {string} file
 */
function glueRel(build, file) {
  return `packages/core/wasm/${build}/${file}`;
}

/**
 * @param {string} root
 * @param {string} rel
 */
function requireGlue(root, rel) {
  const abs = path.join(root, rel);
  if (!existsSync(abs)) fail(`[wasm-interface] ${rel} missing: run scripts/build-wasm.sh`);
  return abs;
}

/**
 * @param {Uint8Array} bytes
 * @param {{ i: number }} cursor
 */
function readLeb(bytes, cursor) {
  let result = 0;
  let shift = 0;
  let byte = 0;
  do {
    const next = bytes[cursor.i];
    if (next === undefined) throw new Error("wasm ended inside a leb128");
    cursor.i += 1;
    byte = next;
    result |= (byte & 0x7f) << shift;
    shift += 7;
  } while ((byte & 0x80) !== 0);
  return result >>> 0;
}

/**
 * @param {Uint8Array} bytes
 * @param {{ i: number }} cursor
 */
function valtypes(bytes, cursor) {
  const count = readLeb(bytes, cursor);
  /** @type {string[]} */
  const out = [];
  for (let index = 0; index < count; index += 1) {
    const code = bytes[cursor.i];
    if (code === undefined) throw new Error("wasm ended inside a valtype");
    cursor.i += 1;
    const name = VALTYPE[code];
    if (name === undefined) throw new Error(`unknown wasm valtype ${code}`);
    out.push(name);
  }
  return out;
}

/**
 * @param {Uint8Array} bytes
 * @param {{ i: number }} cursor
 * @param {number} kind
 */
function skipImport(bytes, cursor, kind) {
  if (kind !== 0) throw new Error(`wasm import is not a function (kind ${kind})`);
  readLeb(bytes, cursor);
}

/**
 * @param {string} root
 * @param {string} build
 */
function wasmLines(root, build) {
  const bytes = readFileSync(requireGlue(root, glueRel(build, "gwen_core_bg.wasm")));
  const cursor = { i: 8 };
  /** @type {string[]} */
  const types = [];
  let importFuncs = 0;
  /** @type {number[]} */
  const funcs = [];
  /** @type {string[]} */
  const lines = [];
  while (cursor.i < bytes.length) {
    const id = bytes[cursor.i];
    if (id === undefined) break;
    cursor.i += 1;
    const size = readLeb(bytes, cursor);
    const end = cursor.i + size;
    if (id === 1) {
      const count = readLeb(bytes, cursor);
      for (let index = 0; index < count; index += 1) {
        if (bytes[cursor.i] !== 0x60) throw new Error("wasm type section is not a functype");
        cursor.i += 1;
        const params = valtypes(bytes, cursor);
        const results = valtypes(bytes, cursor);
        types.push(`(${params.join(",")})->(${results.join(",")})`);
      }
    } else if (id === 2) {
      const count = readLeb(bytes, cursor);
      for (let index = 0; index < count; index += 1) {
        const moduleLen = readLeb(bytes, cursor);
        cursor.i += moduleLen;
        const nameLen = readLeb(bytes, cursor);
        cursor.i += nameLen;
        const kind = bytes[cursor.i];
        if (kind === undefined) throw new Error("wasm ended inside an import");
        cursor.i += 1;
        if (kind === 0) importFuncs += 1;
        skipImport(bytes, cursor, kind);
      }
    } else if (id === 3) {
      const count = readLeb(bytes, cursor);
      for (let index = 0; index < count; index += 1) funcs.push(readLeb(bytes, cursor));
    } else if (id === 7) {
      const count = readLeb(bytes, cursor);
      for (let index = 0; index < count; index += 1) {
        const length = readLeb(bytes, cursor);
        const name = Buffer.from(bytes.subarray(cursor.i, cursor.i + length)).toString();
        cursor.i += length;
        const kind = bytes[cursor.i];
        if (kind === undefined) throw new Error("wasm ended inside an export");
        cursor.i += 1;
        const funcIndex = readLeb(bytes, cursor);
        if (kind !== 0) continue;
        if (
          !name.startsWith("engine_") &&
          !name.startsWith("physics") &&
          !name.startsWith("jsentityid_") &&
          !FREE_FUNCTIONS.has(name)
        ) {
          continue;
        }
        const signature = types[funcs[funcIndex - importFuncs] ?? -1];
        if (signature === undefined) throw new Error(`wasm export ${name} has no type`);
        lines.push(`${name} ${signature}`);
      }
    }
    cursor.i = end;
  }
  return lines.sort();
}

/** @param {object} fn */
function paramsOf(fn) {
  const source = Function.prototype.toString.call(fn);
  const head = source.slice(0, source.indexOf("{"));
  return head.match(/\(([^)]*)\)/)?.[1]?.trim() ?? "";
}

/**
 * @param {Record<string, unknown>} glue
 * @param {string} label
 */
function freeLines(glue, label) {
  return Object.keys(glue)
    .filter((name) => !GLUE_RUNTIME.has(name))
    .sort()
    .map((name) => {
      const fn = glue[name];
      if (typeof fn !== "function") throw new Error(`${label}.${name} is not a function`);
      return `${name}(${paramsOf(fn)})`;
    });
}

/**
 * @param {object} proto
 * @param {string} label
 */
function prototypeLines(proto, label) {
  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== "constructor")
    .sort()
    .map((name) => {
      const desc = Object.getOwnPropertyDescriptor(proto, name);
      const fn = desc?.get ?? desc?.value;
      if (typeof fn !== "function") throw new Error(`${label}.${name} is not a function`);
      const prefix = desc?.get !== undefined ? "get " : "";
      return `${prefix}${name}(${paramsOf(fn)})`;
    });
}

/**
 * @param {string} root
 * @param {string} rel
 */
async function loadGlue(root, rel) {
  let loaded;
  try {
    loaded = await import(pathToFileURL(requireGlue(root, rel)).href);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    fail(`[wasm-interface] ${rel} failed to load: ${message}`);
  }
  if (typeof loaded !== "object" || loaded === null) {
    fail(`[wasm-interface] ${rel} failed to load: missing Engine or JsEntityId`);
  }
  const engine = loaded.Engine;
  const entity = loaded.JsEntityId;
  if (typeof engine !== "function" || typeof entity !== "function") {
    fail(`[wasm-interface] ${rel} failed to load: missing Engine or JsEntityId`);
  }
  return { loaded, engine, entity };
}

/**
 * @param {string} root
 * @param {string} build
 */
async function jsLines(root, build) {
  const { loaded, engine, entity } = await loadGlue(root, glueRel(build, "gwen_core.js"));
  return [
    ...prototypeLines(engine.prototype, `${build} Engine`),
    ...prototypeLines(entity.prototype, `${build} JsEntityId`),
    ...freeLines(loaded, `${build} glue`),
  ].sort();
}

const THROWS = "throw takeObject(";

/** The constructor text of a class source, or "" when the class has none. @param {string} source */
function constructorSource(source) {
  const head = /(?<![\w.])constructor\s*\([^)]*\)\s*\{/.exec(source);
  if (head === null) return "";
  let depth = 0;
  for (let index = head.index + head[0].length - 1; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(head.index, index + 1);
  }
  return "";
}

/**
 * Members whose glue body holds `throw takeObject(`, named as the dts names them.
 * @param {Function} cls
 * @param {string} owner
 */
function fallibleMembers(cls, owner) {
  /** @type {string[]} */
  const out = [];
  if (constructorSource(Function.prototype.toString.call(cls)).includes(THROWS)) {
    out.push(`${owner}.constructor`);
  }
  for (const name of Object.getOwnPropertyNames(cls.prototype)) {
    if (name === "constructor") continue;
    const desc = Object.getOwnPropertyDescriptor(cls.prototype, name);
    const fn = desc?.get ?? desc?.value;
    if (typeof fn === "function" && Function.prototype.toString.call(fn).includes(THROWS)) {
      out.push(`${owner}.${name}`);
    }
  }
  return out;
}

/**
 * @param {string} root
 * @param {string} dir the build folder, `light` or `light-dev`
 */
async function fallibleLines(root, dir) {
  const { loaded, engine, entity } = await loadGlue(root, glueRel(dir, "gwen_core.js"));
  /** @type {string[]} */
  const out = [...fallibleMembers(engine, "Engine"), ...fallibleMembers(entity, "JsEntityId")];
  for (const name of Object.keys(loaded)) {
    if (GLUE_RUNTIME.has(name)) continue;
    const fn = loaded[name];
    if (typeof fn === "function" && Function.prototype.toString.call(fn).includes(THROWS)) {
      out.push(name);
    }
  }
  return out.sort();
}

/**
 * @param {string} root
 * @param {string} build
 */
function dtsLines(root, build) {
  const rel = glueRel(build, "gwen_core.d.ts");
  const source = readFileSync(requireGlue(root, rel), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const end = source.indexOf("export type InitInput");
  if (end === -1) fail(`[wasm-interface] ${rel} has no InitInput type`);
  /** @type {string[]} */
  const lines = [];
  /** @type {string | null} */
  let owner = null;
  for (const raw of source.slice(0, end).split("\n")) {
    const line = raw.trim().replace(/\s+/g, " ");
    if (line === "") continue;
    const cls = /^export class (\w+) \{$/.exec(line);
    if (cls?.[1] !== undefined) {
      owner = cls[1];
    } else if (line === "}") {
      owner = null;
    } else if (owner !== null) {
      lines.push(`${owner}.${line}`);
    } else if (line.startsWith("export function ")) {
      lines.push(line.slice("export function ".length));
    } else {
      fail(`[wasm-interface] ${rel} has an unexpected line: ${line}`);
    }
  }
  return lines.sort();
}

/** @param {string} root */
function lockVersion(root) {
  const lockPath = path.join(root, "Cargo.lock");
  if (!existsSync(lockPath)) fail("[wasm-interface] Cargo.lock missing: run scripts/build-wasm.sh");
  const version = readWasmBindgenVersion(readFileSync(lockPath, "utf8"));
  if (!version) fail("[wasm-interface] Cargo.lock has no wasm-bindgen version");
  return version;
}

/** @param {string} root The names of the `lock: true` rows; none is an error. */
function lockRows(root) {
  const rows = readBuilds(root).filter((row) => row.lock);
  if (rows.length === 0) {
    throw new Error("[wasm-interface] no build has lock: true in wasm-size.json builds");
  }
  return rows;
}

/** @param {string} root */
async function writeLocks(root) {
  const rows = lockRows(root);
  const pins = readPins(root);
  const foundRust = observedVersion("rustc");
  const foundPack = observedVersion("wasm-pack");
  if (foundRust !== pins.rust || foundPack !== pins.wasmPack) {
    fail(
      `[wasm-interface] --write needs rustc ${pins.rust} and wasm-pack ${pins.wasmPack} (found rustc ${foundRust}, wasm-pack ${foundPack}): the lock is generated with the pinned toolchain, never by hand`,
    );
  }
  /** @type {{ build: string, names: string[], rawExports: string[], imports: string[], js: string[], wasm: string[], dts: string[], fallible: string[] }[]} */
  const shapes = [];
  for (const { name: build } of rows) {
    shapes.push({
      build,
      ...(await loadContract(root, build)),
      js: await jsLines(root, build),
      wasm: wasmLines(root, build),
      dts: dtsLines(root, build),
      fallible: await fallibleLines(root, build),
    });
  }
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
        js: shape.js,
        wasm: shape.wasm,
        dts: shape.dts,
        fallible: shape.fallible,
      })}\n`,
    );
  }
}

/**
 * Items of `items` beyond their count in `other`, sorted. A line listed twice counts twice.
 * @param {string[]} items
 * @param {string[]} other
 */
function surplus(items, other) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const item of other) counts.set(item, (counts.get(item) ?? 0) + 1);
  /** @type {string[]} */
  const out = [];
  for (const item of items) {
    const left = counts.get(item) ?? 0;
    if (left > 0) counts.set(item, left - 1);
    else out.push(item);
  }
  return out.sort();
}

/**
 * @param {string} build
 * @param {string} field
 * @param {string[]} built
 * @param {string[]} locked
 * @param {boolean} allowExtra
 * @returns {string | null}
 */
function diffLine(build, field, built, locked, allowExtra) {
  const plus = allowExtra ? [] : surplus(built, locked);
  const minus = surplus(locked, built);
  const same = allowExtra
    ? minus.length === 0
    : built.length === locked.length && built.every((item, index) => item === locked[index]);
  if (same) return null;
  return `[wasm-interface] ${build}.${field} differs: +[${plus.join(", ")}] -[${minus.join(", ")}]`;
}

/** @param {string} root @param {string} build */
function readLock(root, build) {
  const rel = `scripts/wasm-interface/${build}.lock.json`;
  const abs = path.join(root, rel);
  if (!existsSync(abs)) return { error: `[wasm-interface] ${rel} missing: run --write` };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(abs, "utf8"));
  } catch {
    return { error: `[wasm-interface] ${rel} is not JSON: run --write` };
  }
  const names = parsed && typeof parsed === "object" ? stringList(parsed.names) : null;
  const rawExports = parsed && typeof parsed === "object" ? stringList(parsed.rawExports) : null;
  const imports = parsed && typeof parsed === "object" ? stringList(parsed.imports) : null;
  const js = parsed && typeof parsed === "object" ? stringList(parsed.js) : null;
  const wasm = parsed && typeof parsed === "object" ? stringList(parsed.wasm) : null;
  const dts = parsed && typeof parsed === "object" ? stringList(parsed.dts) : null;
  const fallible = parsed && typeof parsed === "object" ? stringList(parsed.fallible) : null;
  if (
    !names ||
    !rawExports ||
    !imports ||
    !js ||
    !wasm ||
    !dts ||
    !fallible ||
    typeof parsed.build !== "string" ||
    typeof parsed.wasmBindgen !== "string"
  ) {
    return { error: `[wasm-interface] ${rel} is incomplete: run --write` };
  }
  return {
    lock: {
      build: parsed.build,
      wasmBindgen: parsed.wasmBindgen,
      names,
      rawExports,
      imports,
      js,
      wasm,
      dts,
      fallible,
    },
  };
}

/**
 * One line per `<build>.lock.json` of scripts/wasm-interface/ with no `lock: true` row,
 * sorted by name; any other file of the folder is ignored.
 * @param {string} root
 * @param {{ name: string }[]} rows
 * @returns {string[]}
 */
function orphanLocks(root, rows) {
  const folder = path.join(root, "scripts/wasm-interface");
  if (!existsSync(folder)) return [];
  const known = new Set(rows.map((row) => row.name));
  return readdirSync(folder)
    .filter((file) => file.endsWith(".lock.json"))
    .map((file) => file.slice(0, -".lock.json".length))
    .filter((build) => !known.has(build))
    .sort()
    .map(
      (build) =>
        `[wasm-interface] ${build}.lock.json has no lock row: set lock: true or delete the file`,
    );
}

/** @param {string} root */
async function checkLocks(root) {
  const rows = lockRows(root);
  const version = lockVersion(root);
  /** @type {string[]} */
  const diffs = orphanLocks(root, rows);
  for (const { name: build, dev: hasDev } of rows) {
    const read = readLock(root, build);
    const contract = await loadContract(root, build);
    const built = {
      names: [...contract.names].sort(),
      rawExports: [...contract.rawExports].sort(),
      imports: [...contract.imports].sort(),
      js: await jsLines(root, build),
      wasm: wasmLines(root, build),
      dts: dtsLines(root, build),
      fallible: await fallibleLines(root, build),
    };
    const dev = hasDev
      ? {
          contract: await loadContract(root, `${build}-dev`),
          fallible: await fallibleLines(root, `${build}-dev`),
        }
      : null;
    if ("error" in read) {
      diffs.push(read.error);
      continue;
    }
    const lock = read.lock;
    if (lock.build !== build) {
      diffs.push(`[wasm-interface] ${build}.build differs: lock says ${lock.build}`);
    }
    if (lock.wasmBindgen !== version) {
      diffs.push(
        `[wasm-interface] ${build}.wasmBindgen differs: Cargo.lock ${version} != lock ${lock.wasmBindgen}`,
      );
    }
    for (const field of ["names", "rawExports", "imports", "js", "wasm", "dts", "fallible"]) {
      const line = diffLine(build, field, built[field], lock[field], false);
      if (line) diffs.push(line);
    }
    if (!dev) continue;
    const devBuilt = {
      names: [...dev.contract.names].sort(),
      rawExports: [...dev.contract.rawExports].sort(),
      imports: [...dev.contract.imports].sort(),
      fallible: dev.fallible,
    };
    for (const field of ["names", "rawExports", "imports", "fallible"]) {
      const line = diffLine(
        `${build}-dev`,
        field,
        devBuilt[field],
        lock[field],
        field === "imports",
      );
      if (line) diffs.push(line);
    }
  }
  if (diffs.length > 0) fail(diffs.join("\n"));
}

async function main() {
  const { mode, root } = parseArgs(process.argv.slice(2));
  if (mode === "write") await writeLocks(root);
  else await checkLocks(root);
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    fail(error instanceof Error ? error.message : String(error));
  });
}
