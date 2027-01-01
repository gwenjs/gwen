# Fonctions de définition

Un kit peut offrir `defineLevel`, `defineEnemy` ou `useFoes`. Le champ [`definers`](/fr/api/schema#definers) de son module dit ce que chacune fabrique, et le build lit son appel comme un appel de GWEN.

## Un exemple

Les blocs montrent le kit tel que le jeu le voit. Vous écrivez `index.ts` et `module.ts` dans le dossier de votre kit, et son `package.json` les exporte en `.` et `./module`.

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

Le jeu y gagne ceci :

- `Cave` et `Camp` sont des scènes : trouvées, nommées, typées et rechargées comme celles de `defineScene`.
- `Slime` a le nom de sa variable : le build écrit `defineEnemy("Slime", 3)`.
- La requête de `useFoes` est remontée : `[Health]` est construit une fois, hors du système.
- `keepAlive` agit : faites `push` vers une autre scène et `Cave` s’endort.

## Les champs

- `from` est comparé lettre à lettre avec la source de l’import. Un paquet qui exporte la fonction par deux chemins déclare une définition pour chaque chemin.
- `takesName` écrit le nom de la variable en premier argument, pour un acteur, un système et un préfab seulement. Le jeu nomme les autres, comme dans `defineLevel("Cave", …)`.
- `optionsAt`, pour une scène seulement, est la position à partir de 0 de l’argument qui porte les options de la scène.

## Les options d’une scène

Avec `optionsAt`, écrivez `defineScene<GwenSceneName, SceneOptions>(name, buildLevel(level), { ...level })`, comme `defineLevel`. GWEN lit les options d’une scène plus tard, la copie laisse donc le paquet utiliser `level` comme il veut. Chaque option garde sa clé et son sens. Un paquet qui renomme ou calcule une option ne met pas `optionsAt` : les fonctionnalités de scène restent dans le build et cela marche. Dans `panel.ts` ci-dessous, le paquet déclare `definePanel` avec `optionsAt: 1`.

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

Le build lit les options à l’appel du jeu. Il peut laisser hors du build la fonctionnalité d’une option ajoutée en route, et le jeu s’arrête alors avec `CORE:FEATURE_DISABLED`. Pour réparer, n’écrivez rien sur `level` avant la copie, ou donnez `level` lui-même à `defineScene` ; un paquet qui doit ajouter une option à lui ne met pas `optionsAt`.

## Les erreurs

Une entrée fausse arrête `vite build` et `gwen dev` avec `APP:CONFIG_INVALID` : un champ faux, le même couple `call` et `from` deux fois, un `from` qui ne se résout pas, ou un module qui n’exporte pas `call`. Un kit installé dans `node_modules` n’est pas vérifié pour ce dernier cas. Un kit lié est vérifié : liez votre kit à un jeu pendant que vous l’écrivez.

## Les limites

- Une fonction donnée par son nom à une définition d’acteur, comme dans `defineEnemy({ setup })`, n’est pas lue pour `useActor`.
- Avec `takesName`, un nom que le build ne sait pas lire (un import, un paramètre, un `let`) n’est pas vu comme un nom : le nom de la variable s’écrit avant lui.
- Dans les arguments d’une définition d’acteur, `useActor` sur une liaison hors de la portée du module lève `VITE:TRANSFORM_UNSUPPORTED`.
- Les boucles de lignes d’une requête déclarée restent telles qu’écrites.
- Les arguments d’une définition de scène ne sont pas une factory de GWEN : un `self.onEnter` async n’y est pas enveloppé.
