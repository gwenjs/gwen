/** @file Shared set-up of the scene navigation tests: real engines, stopped after each test. */

import { expect } from "vitest";
import type { GwenSceneNavigator } from "@gwenjs/schema";

import type { GwenEngine } from "../../../src/index.js";
import { createEngine } from "../../../src/node.js";
import { defineScene } from "../../../src/scene-entry.js";
import type { SceneFactory } from "../../../src/scene-entry.js";

const engines: GwenEngine[] = [];

/** An engine started for the test. `options` adds to the defaults, for a fixed-step engine. */
export async function boot(
  options: Partial<NonNullable<Parameters<typeof createEngine>[0]>> = {},
): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 64, ...options });
  engines.push(engine);
  await engine.startExternal();
  return engine;
}

/** Stop every engine `boot` made, then rethrow the first failure. */
export async function stopEngines(): Promise<void> {
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
}

export function manifestOf(
  ...scenes: SceneFactory[]
): (r: { register(s: SceneFactory): void }) => void {
  return (registry) => scenes.forEach((scene) => registry.register(scene));
}

export function plainScenes(...names: string[]): SceneFactory[] {
  return names.map((name) => defineScene(name, () => {}));
}

/** The navigator of `engine`. A missing one fails here, on an assertion, not on a later read. */
export function navigatorOf(engine: GwenEngine): GwenSceneNavigator {
  const navigator = engine.tryInject("scenes");
  expect(navigator).toBeDefined();
  if (navigator === undefined) throw new Error("no scenes navigator was provided");
  return navigator;
}

export function gate(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** What `promise` rejected with (the value, when it resolved). */
export function rejectionOf<T>(promise: Promise<T>): Promise<unknown> {
  return promise.catch((error: unknown) => error);
}

/** Advance `count` frames of 0.1 s; a macrotask passes after each, so a move runs on between two. */
export async function frames(engine: GwenEngine, count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) {
    await engine.advance(0.1);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/** Record each transition gate of `engine` as `kind from>to`. */
export function watchGates(engine: GwenEngine): string[] {
  const gates: string[] = [];
  engine.hooks.hook("scene:transition:leave", (p) => void gates.push(`leave ${p.from}>${p.to}`));
  engine.hooks.hook("scene:transition:enter", (p) => void gates.push(`enter ${p.from}>${p.to}`));
  return gates;
}
