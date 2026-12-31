/**
 * @file A save of an actor that waits in its pool under a modal scene leaves its picture hidden:
 * `useOwnerVisibility` of the renderer core. Real dev server, real page, real write.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { countLoads, loads, openApp, waitFrames, type App } from "./support";

declare global {
  interface Window {
    /** Pushes the modal scene over the level. */
    __ownerCover?(): Promise<unknown>;
    /** Gives the actor of the level back to its pool. */
    __ownerRelease?(): void;
    /** Acquires it again. */
    __ownerTake?(): void;
  }
}

const HERO = "src/actors/hero.ts";

/** An actor with a picture of its own, which shows what `useOwnerVisibility` tells. */
const hero = (version: string): string =>
  `import { defineActor, definePrefab, onDestroy } from "@gwenjs/core/actor";
import * as renderer from "@gwenjs/renderer-core";
import { Score } from "../components/Score";
const Prefab = definePrefab([{ def: Score, defaults: { value: 1 } }]);
export const Hero = defineActor("hero", Prefab, () => {
  const picture = document.createElement("div");
  picture.id = "owner-picture";
  picture.textContent = "${version}";
  document.body.append(picture);
  onDestroy(() => picture.remove());
  // Read from the namespace: a missing export fails the test on the picture, not on the import.
  renderer.useOwnerVisibility?.("useProbe", (shown) => {
    picture.style.display = shown ? "" : "none";
  });
  return {};
});
`;

const LEVEL = `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineActorPool, useActorPool } from "@gwenjs/core/actor";
import { Hero } from "../actors/hero";
const Pool = defineActorPool(Hero, { size: 1 });
export const level = defineScene("level", () => {
  const pool = useActorPool(Pool);
  onEnter(() => {
    let id = pool.acquire();
    window.__ownerRelease = () => pool.release(id);
    window.__ownerTake = () => void (id = pool.acquire());
  });
});
`;

const COVER = `import { defineScene } from "@gwenjs/core/scene";
export const cover = defineScene("cover", () => {}, { overlay: "modal" });
`;

const PROBE = `import { useEngine } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";
export default definePlugin(() => ({
  name: "hmr:probe",
  setup() {
    const engine = useEngine();
    window.__ownerCover = () => engine.inject("scenes").push("cover");
    window.__hmrProbe = {
      snapshot: () => ({ state: "", scene: null, entityCount: 0, frameCount: engine.getStats().frameCount }),
    };
  },
}));
`;

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

test("a saved pooled actor stays hidden until acquired", async ({ page }) => {
  await countLoads(page);
  app = await openApp({
    without: [
      "src/actors/Extra.ts",
      "src/actors/Marker.ts",
      "src/layouts/Hud.ts",
      "src/systems/Counter.ts",
    ],
    files: {
      "gwen.config.ts": `import { defineConfig } from "@gwenjs/app";
export default defineConfig({ mainScene: "level", engine: { maxEntities: 1000 } });
`,
      "src/plugins/probe.ts": PROBE,
      "src/scenes/menu.ts": `import { defineScene } from "@gwenjs/core/scene";
export const menu = defineScene("menu", () => {});
`,
      "src/scenes/level.ts": LEVEL,
      "src/scenes/cover.ts": COVER,
      [HERO]: hero("v1"),
    },
  });
  await page.goto(app.url);
  await waitFrames(page);
  const picture = page.locator("#owner-picture");
  await expect(picture).toBeVisible();

  await page.evaluate(async () => {
    await window.__ownerCover?.();
    window.__ownerRelease?.();
    // The release is flushed at the end of the frame.
    for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame);
  });
  await expect(picture).toBeHidden();

  const swapped = page.waitForEvent("console", (m) => m.text().includes("applied actor hero"));
  writeFileSync(join(app.root, HERO), hero("v2"));
  await swapped;
  await expect(picture).toHaveText("v2");
  await expect(picture).toBeHidden();

  await page.evaluate(() => window.__ownerTake?.());
  await expect(picture).toBeVisible();
  expect(await loads(page)).toBe(1);
});
