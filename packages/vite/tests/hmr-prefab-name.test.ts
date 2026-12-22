/**
 * Tests @gwenjs/vite
 * A prefab module edited under a real dev server: the actor installed in a real engine is hot
 * swapped with the reloaded one, and its prefab keeps its name.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ActorDefinition } from "@gwenjs/core/actor";
import type { hotReplaceActor } from "@gwenjs/core/hmr";
import type { createEngine } from "@gwenjs/core/node";
import { afterEach, describe, expect, it } from "vitest";
import { gwenVitePlugin } from "../src/plugins/index.js";
import type { GwenViteOptions } from "../src/types.js";
import { createServer } from "./isolated-server.js";

declare const __GWEN_DEV__: boolean;

const PACKAGE = fileURLToPath(new URL("../", import.meta.url));

/** The core the game modules import: the test drives the engine and the swap through it. */
const CORE = `export { createEngine } from "@gwenjs/core/node";
export { hotReplaceActor } from "@gwenjs/core/hmr";
`;

const POS = `import { defineComponent, Types } from "@gwenjs/core";
export const Pos = defineComponent({ name: "HmrPrefabPos", schema: { x: Types.f32 } });
`;

const prefabSource = (x: number): string => `import { definePrefab } from "@gwenjs/core/actor";
import { Pos } from "./pos";
export const BulletPrefab = definePrefab([{ def: Pos, defaults: { x: ${x} } }]);
`;

const ACTOR = `import { defineActor } from "@gwenjs/core/actor";
import { BulletPrefab } from "../prefab";
export const Bullet = defineActor("Bullet", BulletPrefab, () => ({}));
`;

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A project under this package, so `@gwenjs/core` resolves. */
function project(): string {
  const root = mkdtempSync(join(PACKAGE, ".prefab-name-hmr-"));
  roots.push(root);
  mkdirSync(join(root, "src", "actors"), { recursive: true });
  writeFileSync(join(root, "src", "core.ts"), CORE);
  writeFileSync(join(root, "src", "pos.ts"), POS);
  writeFileSync(join(root, "src", "prefab.ts"), prefabSource(1));
  writeFileSync(join(root, "src", "actors", "bullet.ts"), ACTOR);
  return root;
}

/** Installs the actor, edits the prefab module twice and swaps the reloaded actor each time. */
async function editTwice(options: GwenViteOptions, name: string): Promise<void> {
  const root = project();
  const server = await createServer({
    configFile: false,
    root,
    logLevel: "silent",
    appType: "custom",
    plugins: [gwenVitePlugin(options)],
    server: { host: "127.0.0.1", middlewareMode: true, hmr: false, watch: null },
  });
  try {
    const core = await server.ssrLoadModule("/src/core.ts");
    const boot: typeof createEngine = core.createEngine;
    const swap: typeof hotReplaceActor = core.hotReplaceActor;
    const load = async (): Promise<ActorDefinition<void, object>> =>
      (await server.ssrLoadModule("/src/actors/bullet.ts")).Bullet;

    const installed = await load();
    const engine = await boot();
    try {
      await engine.use(installed._plugin);
      installed._plugin.spawn();
      let previous = installed;
      for (const x of [2, 3]) {
        const file = join(root, "src", "prefab.ts");
        writeFileSync(file, prefabSource(x));
        server.environments.ssr.moduleGraph.onFileChange(file);
        const next = await load();
        expect(next, `edit to ${x}`).not.toBe(previous);
        expect(await swap(previous, next)).toEqual({
          status: "applied",
          kind: "actor",
          name: "Bullet",
          count: 1,
        });
        expect(installed._prefab.__prefabName__, `edit to ${x}`).toBe(name);
        expect(installed._prefab.components[0]?.defaults, `edit to ${x}`).toEqual({ x });
        previous = next;
      }
    } finally {
      await engine.stop();
    }
  } finally {
    await server.close();
  }
}

describe("a prefab edit under the dev server", () => {
  it.runIf(__GWEN_DEV__)(
    "two swapped prefab edits keep its name on the installed actor unless disableNameInjection",
    async () => {
      await editTwice({}, "BulletPrefab");
      await editTwice({ prefab: { disableNameInjection: true } }, "anonymous");
    },
    120_000,
  );
});
