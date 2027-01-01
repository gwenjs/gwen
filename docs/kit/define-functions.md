# Define functions

A kit can offer `defineLevel`, `defineEnemy` or `useFoes`. The field [`definers`](/api/schema#definers) of its module says what each one makes, and the build reads a call of it as a call of GWEN.

## One example

The blocks show the kit as the game sees it. You write `index.ts` and `module.ts` in the folder of your kit, and its `package.json` exports them as `.` and `./module`.

**node_modules/@my-scope/kit/index.ts**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActor, type ActorDefinition } from "@gwenjs/core/actor";
import { defineScene, onEnter, useSystem, type SceneOptions } from "@gwenjs/core/scene";
import { useQuery, type ComponentDef, type DiscoverablePlugin } from "@gwenjs/core/system";
import type { GwenSceneName } from "@gwenjs/schema";

export const Health = defineComponent({ name: "Health", schema: { hp: Types.i32 } });
type Enemy = ActorDefinition<void, void>;
export interface Level extends SceneOptions {
  readonly enemies: readonly Enemy[];
  readonly systems: readonly (() => DiscoverablePlugin)[];
}

export function buildLevel(level: Level) {
  return () => {
    const enemies = level.enemies.map((enemy) => useActor(enemy));
    for (const system of level.systems) useSystem(system());
    onEnter(() => enemies.forEach((enemy) => enemy.spawnOnce()));
  };
}

export function defineLevel(name: GwenSceneName, level: Level) {
  return defineScene<GwenSceneName, SceneOptions>(name, buildLevel(level), { ...level });
}

// The game writes `defineEnemy(3)`, the build calls `defineEnemy("Slime", 3)`.
export function defineEnemy(...args: [hp: number] | [name: string, hp: number]): Enemy {
  const [name, hp] = args.length === 2 ? args : (["Enemy", args[0]] as const);
  return defineActor(name, definePrefab([{ def: Health, defaults: { hp } }]), () => {});
}

export function useFoes<const C extends readonly ComponentDef[]>(components: C) {
  return useQuery(components);
}
```
**node_modules/@my-scope/kit/module.ts**
```ts check
import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "@my-scope/kit" },
  definers: [
    { call: "defineLevel", from: "@my-scope/kit", makes: "scene", optionsAt: 1 },
    { call: "defineEnemy", from: "@my-scope/kit", makes: "actor", takesName: true },
    { call: "useFoes", from: "@my-scope/kit", makes: "query" },
  ],
  setup() {},
});
```
**gwen.config.ts**
```ts check
import { defineConfig } from "@gwenjs/app";
import kit from "@my-scope/kit/module";

export default defineConfig({ modules: [kit()], mainScene: "Cave" });
```
**src/actors.ts**
```ts check
import { defineEnemy } from "@my-scope/kit";

export const Slime = defineEnemy(3);
```
**src/systems.ts**
```ts check
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { Health, useFoes } from "@my-scope/kit";

export const Bleed = defineSystem("Bleed", () => {
  const foes = useFoes([Health]);
  onUpdate(() => {
    for (const chunk of foes) {
      const { hp } = chunk.get(Health);
      for (let i = 0; i < chunk.count; i++) hp[i] -= 1;
    }
  });
});
```
**src/scenes/cave.ts**
```ts check
import { defineLevel } from "@my-scope/kit";
import { Slime } from "../actors";
import { Bleed } from "../systems";

export const Cave = defineLevel("Cave", { enemies: [Slime], systems: [Bleed], keepAlive: true });
```
**src/scenes/camp.ts**
```ts check
import { defineLevel } from "@my-scope/kit";
export const Camp = defineLevel("Camp", { enemies: [], systems: [] });
```

The game gets this:

- `Cave` and `Camp` are scenes: found, named, typed and reloaded like those of `defineScene`.
- `Slime` has the name of its variable: the build writes `defineEnemy("Slime", 3)`.
- The query of `useFoes` is hoisted: `[Health]` is built once, outside the system.
- `keepAlive` acts: `push` another scene and `Cave` sleeps.

## The fields

- `from` is compared letter for letter with the import source. A package that exports the function from two paths declares one definer for each path.
- `takesName` writes the name of the variable as the first argument, for an actor, a system and a prefab only. The game names the others, as in `defineLevel("Cave", …)`.
- `optionsAt`, for a scene only, is the position from 0 of the argument that holds the options of the scene.

## The options of a scene

With `optionsAt`, write `defineScene<GwenSceneName, SceneOptions>(name, buildLevel(level), { ...level })`, as `defineLevel` does. GWEN reads the options of a scene later, so the copy lets the package use `level` as it likes. Each option keeps its key and its meaning. A package that renames or computes an option does not set `optionsAt`: the scene features stay in the build and it works. In `panel.ts` below, the package declares `definePanel` with `optionsAt: 1`.

**node_modules/@my-scope/kit/panel.ts**
```ts check
import { defineScene, type SceneOptions } from "@gwenjs/core/scene";
import type { GwenSceneName } from "@gwenjs/schema";
import { buildLevel, type Level } from "./index.js";
export function definePanel(name: GwenSceneName, level: Level) {
  // Bad: no call of the game shows this `overlay`.
  const panel = Object.assign(level, { overlay: "modal" });
  return defineScene<GwenSceneName, SceneOptions>(name, buildLevel(panel), { ...level });
}
```

The build reads the options at the call of the game. It can leave out the feature of an option added on the way, and the game then stops with `CORE:FEATURE_DISABLED`. To repair it, write nothing on `level` before the copy, or give `level` itself to `defineScene`; a package that must add an option of its own does not set `optionsAt`.

## Errors

A wrong entry stops `vite build` and `gwen dev` with `APP:CONFIG_INVALID`: a wrong field, the same `call` and `from` twice, a `from` that resolves to nothing, or a module that does not export `call`. A kit installed in `node_modules` is not checked for that last one. A linked kit is checked: link your kit to a game while you write it.

## Limits

- A function given by name to an actor definer, as in `defineEnemy({ setup })`, is not read for `useActor`.
- With `takesName`, a name that the build cannot read (an import, a parameter, a `let`) is not seen as a name: the name of the variable is written before it.
- In the arguments of an actor definer, `useActor` on a binding that is not at module scope raises `VITE:TRANSFORM_UNSUPPORTED`.
- The row loops of a definer query stay as written.
- The arguments of a scene definer are no factory of GWEN: an async `self.onEnter` there is not wrapped.
