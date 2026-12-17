/** @file Shared set-up of the scene navigation tests: real engines, stopped after each test. */

import { expect } from "vitest";
import type { GwenSceneNavigator } from "@gwenjs/schema";

import type { GwenEngine } from "../../../src/index.js";
import { createEngine } from "../../../src/node.js";
import { defineScene } from "../../../src/scene-entry.js";
import type { SceneFactory } from "../../../src/scene-entry.js";

const engines: GwenEngine[] = [];

export async function boot(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 64 });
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
