/** The output of `gwen:actor-name` runs, on a real engine. */

import { afterEach, expect, it } from "vitest";
import { startScenes } from "@gwenjs/core/bootstrap";
import { createEngine } from "@gwenjs/core/node";
import { isActor, lists, load, removeModules, transformed } from "./actor-deps-load.js";

type Running = Awaited<ReturnType<typeof createEngine>>;
const engines: Running[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
  removeModules();
});

async function started(): Promise<Running> {
  const engine = await createEngine({ maxEntities: 32 });
  engines.push(engine);
  await engine.startExternal();
  return engine;
}

function isManifest(value: unknown): value is Parameters<typeof startScenes>[1] {
  return typeof value === "function";
}

it("a scene installs the lists in order", async () => {
  const source = [
    'import { defineActor, useActor } from "@gwenjs/core/actor";',
    'import { defineScene } from "@gwenjs/core/scene";',
    "export const Dust = defineActor(() => {});",
    "export const Light = defineActor(() => {});",
    "export const Smoke = defineActor(() => {});",
    "export const Ember = defineActor(() => {});",
    "export const Spark = defineActor(() => { useActor(Dust); useActor(Light); });",
    "export const Burst = defineActor(() => { useActor(Light); useActor(Dust); });",
    "export const Boss = defineActor(() => { useActor(Smoke); useActor(Light); }, { deps: [Burst, Light] });",
    "export const Trail = defineActor(() => { useActor(Dust); useActor(Ember); });",
    'const Level = defineScene("main", () => { useActor(Spark); useActor(Boss); useActor(Trail); });',
    "export const manifest = (registry) => registry.register(Level);",
    "",
  ].join("\n");
  const manifest = (await load(source)).get("manifest");
  if (!isManifest(manifest)) return expect.fail("the module exports no manifest");
  const engine = await started();
  const installed: string[] = [];
  engine.hooks.hook("plugin:registered", (name) => void installed.push(name));

  await startScenes(engine, manifest, "main");

  expect(installed).toEqual(["Spark", "Dust", "Light", "Boss", "Burst", "Smoke", "Trail", "Ember"]);
});

it("the risky forms run", async () => {
  const source = [
    'import { defineActor, useActor } from "@gwenjs/core/actor";',
    'export const A = defineActor("A", () => {});',
    'export const B = defineActor("B", () => {});',
    'export const C = defineActor("C", () => {});',
    "export const Splitter = defineActor(() => { useActor(Splitter); useActor(A); });",
    "export const Alone = defineActor(() => { useActor(Alone); });",
    "const options = { deps: [B] };",
    "const base = { deps: [B] };",
    "const list = undefined;",
    "const none = undefined;",
    "const empty = {};",
    "export let reads = 0;",
    "const counted = { get deps() { reads += 1; return [B]; } };",
    "export const Variable = defineActor(() => { useActor(A); }, options);",
    "export const Counted = defineActor(() => { useActor(A); }, counted);",
    "export const Inherited = defineActor(() => { useActor(A); }, Object.create(options));",
    // The helper the output appends: an option it does not know goes through.
    'export const joined = __gwenDeps({ deps: ["b"], later: 1 }, ["a"]);',
    "export const Base = defineActor(() => { useActor(A); }, { ...base });",
    "export const BaseThen = defineActor(() => { useActor(C); }, { ...base, deps: [A] });",
    "export const ThenBase = defineActor(() => { useActor(C); }, { deps: [A], ...base });",
    "export const NoList = defineActor(() => { useActor(A); }, { deps: list });",
    "export const NoOptions = defineActor(() => { useActor(A); }, none);",
    "export const NoKey = defineActor(() => { useActor(A); }, empty);",
    "export const Chief = defineActor(() => { useActor(Minion); useActor(A); }),",
    '  Minion = defineActor("Minion", () => {});',
    "export const Mixed = defineActor(() => { useActor(A); useActor(Late); }, options),",
    '  Late = defineActor("Late", () => {});',
    "export const Boxed = defineActor(() => { useActor(Boxee); }),",
    "  { Boxee } = { Boxee: A };",
    "export const Rowed = defineActor(() => { useActor(Rowee); }),",
    "  [Rowee] = [B];",
    "",
  ].join("\n");

  const loaded = await load(source);

  expect(lists(loaded)).toEqual({
    Splitter: ["A"],
    Variable: ["B", "A"],
    Base: ["B", "A"],
    BaseThen: ["A", "C"],
    ThenBase: ["B", "C"],
    NoList: ["A"],
    NoOptions: ["A"],
    NoKey: ["A"],
    Chief: ["Minion", "A"],
    Mixed: ["B", "A", "Late"],
    Boxed: ["A"],
    Rowed: ["B"],
    Counted: ["B", "A"],
    Inherited: ["B", "A"],
  });
  expect({ joined: loaded.get("joined"), reads: loaded.get("reads") }).toEqual({
    joined: { later: 1, deps: ["b", "a"] },
    reads: 1,
  });
  const engine = await started();
  const actors = [...loaded.values()].filter(isActor);
  for (const actor of actors) await engine.use(actor.plugin);
  const alive = engine.run(() => actors.map((actor) => engine.isAlive(actor._plugin.spawn())));
  expect(alive).toEqual(actors.map(() => true));
  const code = await transformed(source);
  expect(await transformed(code ?? source)).toBeNull();
});
