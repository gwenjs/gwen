/** The vite output of an actor with no prefab runs. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";
import type { ActorDefinition } from "@gwenjs/core/actor";
import { createEngine } from "@gwenjs/core/node";
import { BUILT_IN_UNITS } from "../src/pipeline/registry.js";
import { runPipeline } from "./transform-pipeline/helpers.js";

const SOURCE = [
  'import { defineActor, useActor } from "@gwenjs/core/actor";',
  "",
  "export const Spark = defineActor(() => {});",
  "export const Burst = defineActor(() => {",
  "  useActor(Spark);",
  "});",
  "",
].join("\n");

const testsRoot = fileURLToPath(new URL("./", import.meta.url));
type Running = Awaited<ReturnType<typeof createEngine>>;
const engines: Running[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function isActor(value: unknown): value is ActorDefinition<void, void> {
  return typeof value === "object" && value !== null && "plugin" in value && "_plugin" in value;
}

function actorOf(module: unknown, name: string): ActorDefinition<void, void> {
  const found: unknown =
    typeof module === "object" && module !== null
      ? Object.entries(module).find(([key]) => key === name)?.[1]
      : undefined;
  if (!isActor(found)) return expect.fail(`the module exports no actor ${name}`);
  return found;
}

it("transformed actor runs", async () => {
  const transformed = await runPipeline(SOURCE, { id: "/src/no-prefab.ts", units: BUILT_IN_UNITS });
  const dir = mkdtempSync(join(testsRoot, "no-prefab-"));
  dirs.push(dir);
  const file = join(dir, "actors.ts");
  writeFileSync(file, transformed === null ? SOURCE : transformed.code);
  const loading: Promise<unknown> = import(pathToFileURL(file).href);
  await expect(loading).resolves.toBeDefined();
  const module: unknown = await loading;
  const spark = actorOf(module, "Spark");
  const burst = actorOf(module, "Burst");
  const engine = await createEngine({ maxEntities: 32 });
  engines.push(engine);
  await engine.startExternal();
  await engine.use(spark.plugin);
  await engine.use(burst.plugin);

  const ids = [spark._plugin.spawn(), burst._plugin.spawn()];

  expect({
    names: [spark.__actorName__, burst.__actorName__],
    deps: burst._plugin._deps?.map((plugin) => plugin.name),
    alive: ids.map((id) => engine.isAlive(id)),
  }).toEqual({ names: ["Spark", "Burst"], deps: ["Spark"], alive: [true, true] });
});
