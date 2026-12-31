/**
 * The names that built code imports: the list of `pipeline/built-imports.ts` is complete and
 * public, and code a build already wrote (`fixtures/built-code/`) runs on the core of today.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "oxc-parser";
import { walk } from "oxc-walker";
import { afterEach, expect, it } from "vitest";
import type { ActorDefinition } from "@gwenjs/core/actor";
import { useActor } from "@gwenjs/core/actor";
import { startScenes } from "@gwenjs/core/bootstrap";
import { createEngine } from "@gwenjs/core/node";
import type { EntityId } from "@gwenjs/core";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { _engineSlot, _setCurrentScope, getCurrentScope } from "@gwenjs/kit";
import { BUILT_IN_UNITS, OPTIMIZER_UNITS } from "../src/pipeline/registry.js";
import {
  fixtureCase,
  readAutoImports,
  resolveRelativeId,
  runPipeline,
} from "./transform-pipeline/helpers.js";

interface Listed {
  readonly name: string;
  readonly module: string;
  readonly written: boolean;
}

/** A URL, not a specifier: a missing list is a failed assertion, not a failed import. */
const listUrl = new URL("../src/pipeline/built-imports.ts", import.meta.url).href;
const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const fixturesRoot = fileURLToPath(new URL("./fixtures/", import.meta.url));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isListed(value: unknown): value is Listed {
  if (!isRecord(value)) return false;
  const { name, module, written } = value;
  return typeof name === "string" && typeof module === "string" && typeof written === "boolean";
}

async function loadList(): Promise<readonly Listed[]> {
  const loaded: unknown = await import(/* @vite-ignore */ listUrl).catch(() => undefined);
  const list = isRecord(loaded) ? loaded["BUILT_IMPORTS"] : undefined;
  return Array.isArray(list) ? list.filter(isListed) : [];
}

function keyOf({ module, name }: Listed): string {
  return `${module}#${name}`;
}

/** Every import of `code`, as `module#name`: the local alias does not count. */
function importsOf(id: string, code: string): Set<string> {
  const found = new Set<string>();
  walk(parseSync(id, code).program, {
    enter(node) {
      if (node.type === "ImportExpression") {
        found.add(`${code.slice(node.source.start, node.source.end)}#*`);
      }
      if (node.type === "ExportAllDeclaration") found.add(`${node.source.value}#*`);
      if (node.type === "ExportNamedDeclaration" && node.source !== null) {
        for (const { local } of node.specifiers) {
          found.add(
            `${node.source.value}#${local.type === "Identifier" ? local.name : local.value}`,
          );
        }
      }
      if (node.type !== "ImportDeclaration") return;
      if (node.specifiers.length === 0) found.add(`${node.source.value}#`);
      for (const spec of node.specifiers) {
        let name = spec.type === "ImportNamespaceSpecifier" ? "*" : "default";
        if (spec.type === "ImportSpecifier") {
          name = spec.imported.type === "Identifier" ? spec.imported.name : spec.imported.value;
        }
        found.add(`${node.source.value}#${name}`);
      }
    },
  });
  return found;
}

/** The unit fixtures that build: every `<unit>/<case>` with an input and no `error.json`. */
function fixtureDirs(): string[] {
  const found: string[] = [];
  for (const unit of readdirSync(fixturesRoot, { withFileTypes: true })) {
    if (!unit.isDirectory()) continue;
    for (const entry of readdirSync(join(fixturesRoot, unit.name), { withFileTypes: true })) {
      const dir = join(fixturesRoot, unit.name, entry.name);
      const input = ["input.ts", "input.tsx"].some((file) => existsSync(join(dir, file)));
      const output = ["output.ts", "output.tsx"].some((file) => existsSync(join(dir, file)));
      if (entry.isDirectory() && input && output && !existsSync(join(dir, "error.json"))) {
        found.push(dir);
      }
    }
  }
  return found;
}

/** What the production units add, over every fixture that builds. */
async function addedImports(): Promise<{ readonly cases: number; readonly added: string[] }> {
  const added = new Set<string>();
  const dirs = fixtureDirs();
  for (const dir of dirs) {
    const { input } = fixtureCase(dir);
    const id = join(dir, existsSync(join(dir, "input.tsx")) ? "input.tsx" : "input.ts");
    const built = await runPipeline(input, {
      id,
      root: packageRoot,
      resolveId: resolveRelativeId,
      autoImports: readAutoImports(dir),
      units: [...BUILT_IN_UNITS, ...OPTIMIZER_UNITS],
    });
    if (built === null) continue;
    const before = importsOf(id, input);
    for (const key of importsOf(id, built.code)) {
      if (!before.has(key)) added.add(key);
    }
  }
  return { cases: dirs.length, added: [...added].sort() };
}

const engines: { stop: () => Promise<void> }[] = [];

afterEach(async () => {
  _engineSlot.unset();
  // The older `executeAsync` form never puts the earlier scope back.
  _setCurrentScope(null);
  for (const engine of engines.splice(0)) await engine.stop();
});

async function newEngine(): Promise<Awaited<ReturnType<typeof createEngine>>> {
  const engine = await createEngine({ maxEntities: 32 });
  engines.push(engine);
  return engine;
}

/** The frozen file of the listed `name`, and its module. */
async function frozen(
  name: string,
): Promise<{ readonly code: string; readonly module: Record<string, unknown> }> {
  const entry = (await loadList()).find((listed) => listed.name === name);
  expect(entry?.name, `${name} is listed`).toBe(name);
  const url = new URL(`./fixtures/built-code/${entry?.name}.js`, import.meta.url);
  const code = readFileSync(url, "utf8");
  expect([...importsOf(url.pathname, code)]).toContain(`${entry?.module}#${entry?.name}`);
  const module: unknown = await import(/* @vite-ignore */ url.href);
  if (!isRecord(module)) throw new Error(`${name}: no module`);
  return { code, module };
}

/** Which engine and which scope are current: the handler's (`home`), or the ones before it. */
interface Context {
  readonly engine: "home" | "other" | "none";
  readonly scope: "home" | "other" | "none";
}

const HOME: Context = { engine: "home", scope: "home" };
const BEFORE: Context = { engine: "other", scope: "none" };

function pause(): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/**
 * The `run` of a frozen module, called in the setup of a plugin of `home`. The handler it gives
 * back is then run while `other` is the current engine.
 */
async function mount(name: string) {
  const { module } = await frozen(name);
  const home = await newEngine();
  const other = await newEngine();
  let homeScope: unknown = null;
  const current = (engine: unknown = _engineSlot.tryUse()): Context => {
    const scope = getCurrentScope();
    return {
      engine: engine === home ? "home" : engine === other ? "other" : "none",
      scope: scope === null ? "none" : scope === homeScope ? "home" : "other",
    };
  };
  const reads: Context[] = [];
  const waiting: Context[] = [];
  const probe = {
    record: (engine: unknown) => reads.push(current(engine)),
    wait: pause,
    fail: async () => {
      await pause();
      throw new Error("refused");
    },
    // It reads what is current after its own wait, so while the loop waits for its next value.
    source: async function* () {
      for (const value of [1, 2]) {
        await pause();
        waiting.push(current());
        yield value;
      }
      await pause();
      waiting.push(current());
    },
  };
  let handler: unknown;
  await home.use({
    name: "built-code",
    setup() {
      homeScope = getCurrentScope();
      const run = module["run"];
      if (typeof run === "function") handler = run(probe);
    },
  });
  const invoke = async (): Promise<void> => {
    if (typeof handler !== "function") throw new Error(`${name}: run gave no handler`);
    other.activate();
    await handler();
  };
  return { invoke, current, reads, waiting };
}

it("every import the pipeline adds is in the built-imports list", async () => {
  const list = await loadList();
  const { cases, added } = await addedImports();
  const listed = new Set(list.map(keyOf));
  expect(added.filter((key) => !listed.has(key))).toEqual([]);
  expect(cases).toBeGreaterThan(0);
  expect(list.length).toBeGreaterThan(0);
});

it("each listed name is public and the written ones are in a fixture", async () => {
  const list = await loadList();
  const { cases, added } = await addedImports();
  expect(cases).toBeGreaterThan(0);
  expect(list.length).toBeGreaterThan(0);
  expect(added).toEqual(
    list
      .filter((entry) => entry.written)
      .map(keyOf)
      .sort(),
  );
  for (const entry of list) {
    const module: unknown = await import(/* @vite-ignore */ entry.module);
    const found = isRecord(module) ? typeof module[entry.name] : "no module";
    expect(found, keyOf(entry)).toBe("function");
  }
});

it("the frozen asyncContext code keeps its context", async () => {
  const built = await mount("asyncContext");
  await expect(built.invoke()).rejects.toThrow("refused");
  // One read after an `await`, one after a rejected `await`; the last rejection leaves the handler.
  expect({ reads: built.reads, after: built.current() }).toEqual({
    reads: [HOME, HOME],
    after: BEFORE,
  });
});

it("the frozen asyncEach code keeps its context", async () => {
  const built = await mount("asyncEach");
  await built.invoke();
  expect({ reads: built.reads, waiting: built.waiting, after: built.current() }).toEqual({
    reads: [HOME, HOME, HOME],
    waiting: [BEFORE, BEFORE, BEFORE],
    after: BEFORE,
  });
});

it("the frozen executeAsync code keeps its context", async () => {
  const built = await mount("executeAsync");
  await built.invoke();
  // Nothing on the context after the handler: the older form never put the earlier one back.
  expect(built.reads).toEqual([HOME, HOME]);
});

function isBoss(value: unknown): value is ActorDefinition<void, { summon: () => EntityId }> {
  return isRecord(value) && isRecord(value["_plugin"]);
}

it("the frozen actor installs what its old deps statement names", async () => {
  const { code, module } = await frozen("asyncContext");
  expect(code).toContain("Boss._plugin._deps = [Dep._plugin];");
  const Boss = module["Boss"];
  if (!isBoss(Boss)) throw new Error("the frozen file has no Boss");
  const engine = await newEngine();
  const summoned: boolean[] = [];
  const Level = defineScene("Level", () => {
    const boss = useActor(Boss);
    onEnter(() => {
      boss.spawn();
      summoned.push(engine.isAlive(boss.summon()));
    });
  });
  await startScenes(engine, (registry) => registry.register(Level), "Level");
  // `summon` spawns a `Dep`: only the deps statement installs that actor.
  expect(summoned).toEqual([true]);
});
