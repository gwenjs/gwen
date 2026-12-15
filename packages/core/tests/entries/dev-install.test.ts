/**
 * The dev side (HMR records, introspection, timing) is plugged into the lower layers by one
 * entries-layer function. Every export that can run user code must call it before user code,
 * so each one targets an entries-layer file of `architecture/map.json`.
 *
 * The call is a real call at module top level, not a bare side-effect import: the package
 * declares `sideEffects: ["./wasm/**"]` only, so a bare import with no used binding is dropped
 * by a consumer bundler and the install would never run.
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const coreDir = fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

const RUNNABLE = [
  ".",
  "./system",
  "./actor",
  "./scene",
  "./tween",
  "./node",
  "./testing",
  "./bootstrap",
];

function textOf(file: string): string {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

function jsonAt(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** `./dist/system-entry.js` is built from `src/system-entry.ts` or `src/system-entry/index.ts`. */
function sourceFor(distFile: string): string | null {
  const rel = distFile.replace(/^\.\/dist\//, "").replace(/\.js$/, "");
  for (const candidate of [`src/${rel}.ts`, `src/${rel}/index.ts`]) {
    if (existsSync(`${coreDir}${candidate}`)) return candidate;
  }
  return null;
}

function entriesLayerPaths(): string[] {
  const map = jsonAt(`${repoRoot}architecture/map.json`);
  if (!isRecord(map) || !Array.isArray(map.rules)) return [];
  for (const rule of map.rules) {
    if (!isRecord(rule) || rule.id !== "layers:@gwenjs/core") continue;
    if (!Array.isArray(rule.layers)) return [];
    for (const layer of rule.layers) {
      if (isRecord(layer) && layer.name === "entries" && Array.isArray(layer.paths)) {
        return layer.paths.filter((path): path is string => typeof path === "string");
      }
    }
  }
  return [];
}

function exportTarget(subpath: string): string {
  const manifest = jsonAt(`${coreDir}package.json`);
  if (!isRecord(manifest) || !isRecord(manifest.exports)) return "";
  const block = new Map(Object.entries(manifest.exports)).get(subpath);
  if (!isRecord(block)) return "";
  return typeof block.import === "string" ? block.import : "";
}

describe("dev install", () => {
  it("every runnable export targets an entries-layer file that imports the dev install", () => {
    const entries = entriesLayerPaths();
    const viteConfig = textOf(`${coreDir}vite.config.ts`);
    const problems: string[] = [];
    for (const subpath of RUNNABLE) {
      const dist = exportTarget(subpath);
      const src = sourceFor(dist);
      if (src === null) {
        problems.push(`${subpath}: no source file for ${dist}`);
        continue;
      }
      const rel = src.replace(/^src\//, "");
      if (!entries.includes(rel)) problems.push(`${subpath}: ${rel} is not in the entries layer`);
      const key = dist.replace(/^\.\/dist\//, "").replace(/\.js$/, "");
      if (!new RegExp(`(?:^|[\\s"])${key}"?\\s*:`, "m").test(viteConfig)) {
        problems.push(`${subpath}: vite entry "${key}" missing`);
      }
      const text = textOf(`${coreDir}${src}`);
      if (!/^import \{ installDev \} from "\.\/dev-install(\.js)?";$/m.test(text)) {
        problems.push(`${subpath}: ${rel} does not import installDev from ./dev-install`);
      }
      if (!/^installDev\(\);$/m.test(text)) {
        problems.push(`${subpath}: ${rel} does not call installDev() at module top level`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("the install is guarded by __GWEN_DEV__", () => {
    const text = textOf(`${coreDir}src/dev-install.ts`);
    const head = "export function installDev(): void {";
    const start = text.indexOf(head);
    expect(start, "src/dev-install.ts must export installDev").toBeGreaterThanOrEqual(0);
    const open = start + head.length;
    let depth = 1;
    let close = -1;
    for (let at = open; at < text.length; at += 1) {
      if (text[at] === "{") depth += 1;
      if (text[at] === "}") depth -= 1;
      if (depth === 0) {
        close = at;
        break;
      }
    }
    expect(close, "installDev body is not closed").toBeGreaterThan(open);
    const body = text.slice(open, close).trim();
    // One guard wraps every write to a slot: nothing sits outside it.
    expect(body.startsWith("if (__GWEN_DEV__) {")).toBe(true);
    let guardDepth = 0;
    let guardEnd = -1;
    for (let at = body.indexOf("{"); at < body.length; at += 1) {
      if (body[at] === "{") guardDepth += 1;
      if (body[at] === "}") guardDepth -= 1;
      if (guardDepth === 0) {
        guardEnd = at;
        break;
      }
    }
    expect(guardEnd).toBe(body.length - 1);
  });
});
