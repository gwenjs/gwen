/**
 * The `await` example of the shared state page, built by `@gwenjs/vite` and played on the real
 * engine. Each scene is played alone, on its own engine.
 */
import { afterEach, expect, it } from "vitest";
import { createRealEngine, startScenes } from "@gwenjs/core/testing";
import { _setCurrentScope, GwenContextError } from "@gwenjs/kit";
import { loadGame } from "./helpers/shared-state-game.js";
import { awaitExamples, type Lang } from "./helpers/shared-state-page.js";

const LANGS = ["en", "fr"] as const;

// An instrumented `await` leaves the entry scope current: the next play must not see it.
afterEach(() => _setCurrentScope(null));

function example(lang: Lang): string {
  const code = awaitExamples(lang)[0]?.code ?? "";
  expect(code, `${lang}: page has no example`).not.toBe("");
  return code;
}

/** Enters `sceneName` alone on a fresh engine and returns what its actor read. */
async function play(code: string, sceneName: string): Promise<readonly unknown[]> {
  const game = await loadGame(code, sceneName);
  const handle = await createRealEngine({ variant: "light", maxEntities: 32 });
  try {
    await handle.advance(0, 1 / 60);
    await startScenes(
      handle.engine,
      (registry) => registry.register(game.scene),
      game.scene.sceneName,
    );
    return [...game.seen];
  } finally {
    await handle.dispose();
    _setCurrentScope(null);
  }
}

it("the page example reads the store after an await written in onEnter", async () => {
  for (const lang of LANGS) {
    expect(await play(example(lang), "Cave"), lang).toEqual([3]);
  }
}, 120_000);

it("the page example reads the store after an await in a withAsyncContext helper", async () => {
  for (const lang of LANGS) {
    expect(await play(example(lang), "Tower"), lang).toEqual([5]);
  }
}, 120_000);

it("the page example throws when the await sits in a plain helper", async () => {
  for (const lang of LANGS) {
    const code = example(lang);
    const plain = code.replace("= withAsyncContext(", "= (");
    expect(plain, lang).not.toBe(code);

    const failure: unknown = await play(plain, "Tower").then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure, lang).toBeInstanceOf(GwenContextError);
    expect(failure, lang).toMatchObject({
      code: "CORE:OUTSIDE_SCENE_CONTEXT",
      composable: "useStore",
    });
  }
}, 120_000);
