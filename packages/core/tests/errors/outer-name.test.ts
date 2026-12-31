/**
 * @file A composable written as the kit guide says names itself (#2073).
 *
 * Each test first reads the guide, EN and FR: the fixture is only worth what the pages show.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GwenContextError, type GwenEngine } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { createEngine } from "@gwenjs/core/node";
import { defineScene } from "@gwenjs/core/scene";
import { startScenes } from "../../src/bootstrap.js";
import { useFrameNumber, usePlatformerMovement } from "./outer-name-kit";

const PAGES = ["../../../../docs/kit/custom-plugin.md", "../../../../docs/fr/kit/custom-plugin.md"];

const read = (file: string): string => readFileSync(join(__dirname, file), "utf8");

/** Code without comments, quote style, line-end `;` or blank lines. */
function bare(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")
    .replaceAll('"', "'")
    .split("\n")
    .map((line) => line.trim().replace(/;$/, ""))
    .filter((line) => line !== "")
    .join("\n");
}

/** The pages with no `ts check` fence that holds the fixture's `name`. */
function pagesWithout(name: string): string[] {
  const fixture = read("outer-name-kit.ts");
  const start = fixture.indexOf(`export function ${name}(`);
  const declaration = bare(fixture.slice(start, fixture.indexOf("\n}", start) + 2));
  return PAGES.filter((page) => {
    const fences = [...read(page).matchAll(/^```ts check\n([\s\S]*?)^```$/gm)];
    return !fences.some((fence) => bare(fence[1] ?? "").includes(declaration));
  });
}

describe("a kit composable names itself", () => {
  const engines: GwenEngine[] = [];

  afterEach(async () => {
    for (const engine of engines.splice(0)) await engine.stop();
  });

  async function open(): Promise<GwenEngine> {
    const engine = await createEngine({ maxEntities: 16 });
    engines.push(engine);
    return engine;
  }

  it("a guide composable called in a scene factory names itself", async () => {
    expect(pagesWithout("usePlatformerMovement")).toEqual([]);
    const engine = await open();
    const scene = defineScene("outer-name-actor", () => {
      usePlatformerMovement();
    });
    const error: unknown = await startScenes(
      engine,
      (registry) => registry.register(scene),
      "outer-name-actor",
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GwenContextError);
    if (!(error instanceof GwenContextError)) return;
    expect(error.code).toBe("CORE:OUTSIDE_ACTOR_CONTEXT");
    expect(error.composable).toBe("usePlatformerMovement");
    expect(error.message.split("\n")[0]).toBe(
      "[usePlatformerMovement()] Called outside defineActor().",
    );
    expect(error.message).not.toContain("useEntityId()");
  });

  it("a guide composable runs in an actor factory", async () => {
    expect(pagesWithout("usePlatformerMovement")).toEqual([]);
    const engine = await open();
    let movement: ReturnType<typeof usePlatformerMovement> | undefined;
    const Actor = defineActor(definePrefab([]), () => {
      movement = usePlatformerMovement();
    });
    await engine.use(Actor._plugin);
    const id = Actor._plugin.spawn();
    await engine.advance(0.016);
    expect(movement?.id).toBe(id);
    expect(movement?.position.x).toBeCloseTo(120 * 0.016);
  });

  it("a guide system composable outside every context names itself", async () => {
    expect(pagesWithout("useFrameNumber")).toEqual([]);
    let error: unknown;
    try {
      useFrameNumber();
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(GwenContextError);
    if (!(error instanceof GwenContextError)) return;
    expect(error.code).toBe("CORE:OUTSIDE_ENGINE_CONTEXT");
    expect(error.composable).toBe("useFrameNumber");

    const engine = await open();
    let frameNumber: (() => number) | undefined;
    const scene = defineScene("outer-name-engine", () => {
      frameNumber = useFrameNumber();
    });
    await startScenes(engine, (registry) => registry.register(scene), "outer-name-engine");
    await engine.advance(0.016);
    expect(frameNumber?.()).toBe(1);
  });
});
