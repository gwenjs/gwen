/** Compile a module of actors with every built-in unit, then run it. */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect } from "vitest";
import type { ActorDefinition } from "@gwenjs/core/actor";
import { BUILT_IN_UNITS } from "../../src/pipeline/registry.js";
import { runPipeline } from "./helpers.js";

const testsRoot = fileURLToPath(new URL("../", import.meta.url));
const dirs: string[] = [];

export function removeModules(): void {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

/** The output of the pipeline, `null` when it leaves the module as it is. */
export async function transformed(source: string): Promise<string | null> {
  const out = await runPipeline(source, { id: "/src/actors.ts", units: BUILT_IN_UNITS });
  return out === null ? null : out.code;
}

/** The exports of the compiled module, once run. */
export async function load(source: string): Promise<ReadonlyMap<string, unknown>> {
  const code = (await transformed(source)) ?? source;
  const dir = mkdtempSync(join(testsRoot, "actor-deps-"));
  dirs.push(dir);
  const file = join(dir, "actors.ts");
  writeFileSync(file, code);
  const loading: Promise<unknown> = import(pathToFileURL(file).href);
  await expect(loading).resolves.toBeDefined();
  const module: unknown = await loading;
  if (typeof module !== "object" || module === null) return new Map();
  return new Map(Object.entries(module));
}

export function isActor(value: unknown): value is ActorDefinition<void, void> {
  return typeof value === "object" && value !== null && "plugin" in value && "_plugin" in value;
}

/** The names each exported actor installs after itself. An actor with no list is left out. */
export function lists(module: ReadonlyMap<string, unknown>): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  for (const [name, value] of module) {
    if (!isActor(value) || value._plugin._deps === undefined) continue;
    found[name] = value._plugin._deps.map((plugin) => plugin.name);
  }
  return found;
}
