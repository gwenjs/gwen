---
title: "@gwenjs/core"
description: "Référence API pour @gwenjs/core."
---

# @gwenjs/core

`pnpm add @gwenjs/core`

Moteur ECS principal, composants, systèmes, acteurs et hooks de cycle de vie du framework GWEN.

## Moteur

**Utilisation :**
```ts check
import { createEngine, useEngine, createLogger } from "@gwenjs/core";
```

### setupGwen(options)

**Signature:**
```ts check
import { setupGwen, type GwenEngine, type GwenEngineOptions } from "@gwenjs/core";

const check: (options?: GwenEngineOptions) => Promise<GwenEngine> = setupGwen;
```

**Description.** Charge le cœur WASM et crée le moteur. C'est le point d'entrée d'une application. Dans le navigateur, `createEngine()` charge le bridge WASM light depuis l'origine de la page quand aucun `_bridge` n'est fourni. Dans Node, importez depuis `@gwenjs/core/node`. `engine.start()` renvoie une promesse. Il lance `CORE:WASM_NOT_INITIALIZED` quand ce bridge n'est pas actif.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| options | `GwenEngineOptions` | Configuration du moteur (`variant`, `maxEntities`, `debug`, `logger`, `introspection`). |

`introspection.maxPageSize` est la plus grande valeur de `limit` que le service d'introspection de développement accepte pour une page d'`entities` (voir [Contrat d'introspection](/fr/api/schema#contrat-d-introspection)). C'est un entier de `1` à `2_000_000`. La valeur par défaut est `1000`. On le fixe sur `createEngine` ou `setupGwen`. Les builds de développement et de production le vérifient, et une valeur hors de cet intervalle lève `CORE:INVALID_CONFIG`. Ce n'est pas un champ de `gwen.config.ts`.

`logger.providers` reçoit chaque message du moteur. Le défaut est le fournisseur console. `[]` ne livre rien. `logger.minLevel`, quand il est fixé, l'emporte sur `debug`. Quand `minLevel` est omis, `debug: true` abaisse le niveau minimum à `debug` ; sinon il vaut `warn`.

**Retourne:** `Promise<GwenEngine>` — le moteur, WASM chargé.

**Exemple:**
```ts check
import { setupGwen } from "@gwenjs/core";

const engine = await setupGwen({
  maxEntities: 10_000,
  variant: "physics2d",
  debug: true,
});
await engine.start();
```

### useEngine()

**Signature:**
```ts check
import { useEngine, type GwenEngine } from "@gwenjs/core";

const check: () => GwenEngine = useEngine;
```

**Description.** Retourne l'instance du moteur courant à l'intérieur d'une configuration système ou composable. Doit être appelé lors de l'initialisation du système.

**Retourne:** `GwenEngine` — le moteur actif.

**Exemple:**
```ts check
import { useEngine } from "@gwenjs/core";
import { defineSystem } from "@gwenjs/core/system";

export const MySystem = defineSystem("MySystem", () => {
  const engine = useEngine();
  console.log(engine.deltaTime);
});
```

### engine.getCapacity()

**Signature:**
```ts check
import type { EngineCapacity, GwenEngine } from "@gwenjs/core";

export function check(engine: GwenEngine): EngineCapacity {
  return engine.getCapacity();
}
```

**Description.** Compte les types de composants et les entités de ce moteur. `componentTypes.max` vaut `128`. `componentTypes.used` baisse quand `unuse` libère les types que le plugin a enregistrés de façon synchrone dans `setup`. Les types qui ont des lignes vivantes ou des requêtes vivantes sont conservés. `entities.alive` est le nombre d'entités vivantes. `entities.max` est `maxEntities`.

**Retourne:** `EngineCapacity` — `{ componentTypes: { used, max }, entities: { alive, max } }`.

**Exemple:**
```ts run
import assert from "node:assert/strict";

const { componentTypes, entities } = engine.getCapacity();
assert.equal(componentTypes.max, 128);
assert.equal(entities.alive, 0);
```

### isEntityDormant(engine, id)

**Signature:**
```ts check
import { isEntityDormant, type EntityId, type GwenEngine } from "@gwenjs/core";

const check: (engine: GwenEngine, id: EntityId) => boolean = isEntityDormant;
```

**Description.** Renvoie `true` quand `id` est une entité vivante que son pool d'acteurs a libérée. Le pool la marque dormante quand le `release()` est vidé, à la fin de la frame : elle vaut donc `false` dans la frame du `release()`. Un `acquire()` qui réutilise son slot la réveille. Une entité morte, une génération périmée, un index jamais alloué, un index au-delà de la capacité et la référence vide (index et génération 4294967295) valent `false`. Un acteur de pool a besoin d'au moins un composant pour que le pool le marque dormant : un acteur sans ligne de composant vaut toujours `false`. Lève `CORE:INVALID_ENTITY_ID` quand `id` n'est pas un bigint, et `CORE:ENGINE_DISPOSED` une fois le moteur arrêté.

**Retourne:** `boolean` — `true` seulement pour une entité vivante et dormante.

**Exemple:**
```ts run
import assert from "node:assert/strict";
import { defineComponent, isEntityDormant, Types } from "@gwenjs/core";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "@gwenjs/core/actor";

const Body = defineComponent({ name: "DocsApiDormantBody", schema: { x: Types.f32 } });
const BodyActor = defineActor(definePrefab([{ def: Body, defaults: { x: 0 } }]), () => ({}));
const BodyPool = defineActorPool(BodyActor, { size: 4 });

await engine.use(BodyActor.plugin);
await engine.use(BodyPool.plugin);
const pool = engine.run(() => useActorPool(BodyPool));
const id = engine.run(() => pool.acquire());

pool.release(id);
assert.equal(isEntityDormant(engine, id), false); // le release est vidé à la fin de la frame
await engine.advance(1 / 60);
assert.equal(isEntityDormant(engine, id), true);
```

### getComponentAfterPendingOps(engine, id, def)

**Signature:**
```ts check
import {
  getComponentAfterPendingOps,
  type ComponentDefinition,
  type ComponentSchema,
  type EntityId,
  type GwenEngine,
  type InferComponent,
} from "@gwenjs/core";

const check: <D extends ComponentDefinition<ComponentSchema>>(
  engine: GwenEngine,
  id: EntityId,
  def: D,
) => Readonly<InferComponent<D>> | undefined = getComponentAfterPendingOps;
```

**Description.** Pour un plugin qui doit savoir, dans une boucle de chunks ouverte, ce qu'une entité contiendra. La boucle retient `destroyEntity`, `removeComponent` et le `addComponent` d'un composant que l'entité n'a pas, ou dont le retrait attend : `getComponent` et `hasComponent` ne les voient pas encore. L'ajout d'un composant que l'entité a déjà s'applique tout de suite. Cette fonction répond ce que `getComponent` répondra une fois appliquées les opérations en attente : les valeurs d'un ajout en attente avec ses valeurs par défaut, et `undefined` pour une ligne absente ou qui va l'être. Quand rien n'attend sur la ligne, elle répond comme `getComponent`. Le résultat est une copie : y écrire ne change rien, et une écriture suivante demande une nouvelle lecture. Ce que fera la factory d'un acteur en attente n'est pas compté. Lève `CORE:INVALID_ENTITY_ID` quand `id` n'est pas un bigint, aussi pour un composant que le moteur n'a jamais enregistré (`getComponent` répond `undefined` dans ce cas), et `CORE:ENGINE_DISPOSED` une fois le moteur arrêté.

**Retourne:** `Readonly<InferComponent<D>> | undefined` — la ligne, ou `undefined` quand l'entité ne l'a pas ou ne l'aura plus.

**Exemple:**
```ts run
import assert from "node:assert/strict";
import { defineComponent, getComponentAfterPendingOps, Types } from "@gwenjs/core";
import { useQuery } from "@gwenjs/core/system";

const Health = defineComponent({
  name: "DocsApiPendingHealth",
  schema: { current: Types.f32, max: Types.f32 },
  defaults: { current: 100, max: 100 },
});
const first = engine.createEntity();
engine.addComponent(first, Health, {});

for (const _chunk of engine.run(() => useQuery([Health]))) {
  const id = engine.createEntity();
  engine.addComponent(id, Health, { current: 5 });
  assert.equal(engine.getComponent(id, Health), undefined); // l'ajout attend
  assert.deepEqual(getComponentAfterPendingOps(engine, id, Health), { current: 5, max: 100 });

  engine.removeComponent(first, Health);
  assert.equal(engine.hasComponent(first, Health), true); // le retrait attend
  assert.equal(getComponentAfterPendingOps(engine, first, Health), undefined);
}
```

### isAliveAfterPendingOps(engine, id)

**Signature:**
```ts check
import { isAliveAfterPendingOps, type EntityId, type GwenEngine } from "@gwenjs/core";

const check: (engine: GwenEngine, id: EntityId) => boolean = isAliveAfterPendingOps;
```

**Description.** Distingue une entité détruite d'une entité vivante qui a perdu un composant : `getComponentAfterPendingOps` répond `undefined` pour les deux. Tant qu'une boucle de chunks est ouverte, le moteur retient `createEntity` et `destroyEntity` : `engine.isAlive` répond `false` pour une entité créée là et `true` pour une entité détruite là. Cette fonction compte les deux. Quand rien n'attend, elle répond comme `engine.isAlive`. Une entité détruite et un id dont le slot a été réutilisé se lisent `false`. Lève `CORE:INVALID_ENTITY_ID` quand `id` n'est pas un bigint, et `CORE:ENGINE_DISPOSED` une fois le moteur arrêté, comme `getComponentAfterPendingOps` (`engine.isAlive` répond encore à ce moment-là).

**Retourne:** `boolean` — `true` seulement pour une entité qui est ou sera vivante.

**Exemple:**
```ts run
import assert from "node:assert/strict";
import {
  defineComponent,
  getComponentAfterPendingOps,
  isAliveAfterPendingOps,
  Types,
} from "@gwenjs/core";
import { useQuery } from "@gwenjs/core/system";

const Health = defineComponent({
  name: "DocsApiAliveHealth",
  schema: { current: Types.f32 },
  defaults: { current: 100 },
});
const removed = engine.createEntity();
const destroyed = engine.createEntity();
engine.addComponent(removed, Health, {});
engine.addComponent(destroyed, Health, {});

for (const _chunk of engine.run(() => useQuery([Health]))) {
  engine.removeComponent(removed, Health);
  engine.destroyEntity(destroyed);

  // Les deux sont sans le composant.
  assert.equal(getComponentAfterPendingOps(engine, removed, Health), undefined);
  assert.equal(getComponentAfterPendingOps(engine, destroyed, Health), undefined);
  // Retiré : encore vivante. Détruite : plus vivante.
  assert.equal(isAliveAfterPendingOps(engine, removed), true);
  assert.equal(isAliveAfterPendingOps(engine, destroyed), false);
  assert.equal(engine.isAlive(destroyed), true); // la destruction attend
}
```

### engine.timeScale

**Type :** `number` — mutable, défaut `1`.

Multiplicateur de temps global appliqué au delta time de chaque frame avant qu'il n'atteigne les systèmes et les acteurs.

| Valeur | Effet |
|---|---|
| `1` | Vitesse normale (défaut) |
| `0` | Le `dt` du pas est `0`. L'état ne change pas. |
| `0.5` | Demi-vitesse (slow motion) |
| `2` | Vitesse double |

Limité à `[0, 100]` à l'exécution. Appliqué après le cap de sécurité `maxDeltaSeconds` — la dilatation temporelle ne cause jamais d'instabilité physique.

```ts run
import assert from "node:assert/strict";

// Le dt du pas devient 0. L'état ne change pas.
engine.timeScale = 0

// Bullet time
engine.timeScale = 0.2

// Avance rapide SimCity
engine.timeScale = 4

// Vitesse normale
engine.timeScale = 1
assert.equal(engine.timeScale, 1);
```

::: tip dt du pas
`engine.timeScale` ne multiplie que le `dt` du pas. Il n'y a pas de `pause()` ni d'état `paused`. Un `timeScale` de `0` rend le `dt` du pas égal à `0`. L'état ne change pas.
:::

## Composants

### defineComponent(options)

**Signature:**
```ts check
import {
  defineComponent,
  type ComponentBody,
  type ComponentDefinition,
  type ComponentSchema,
} from "@gwenjs/core";

interface DefineComponentSignature {
  // Forme objet (recommandée)
  <const N extends string, S extends ComponentSchema>(config: {
    name: N;
    schema: S;
  }): ComponentDefinition<S, N>;
  // Forme factory (schéma dynamique)
  <const N extends string, S extends ComponentSchema>(
    name: N,
    factory: () => ComponentBody<S>,
  ): ComponentDefinition<S, N>;
}

const check: DefineComponentSignature = defineComponent;
```

**Description.** Définit un type de composant SoA (Structure-of-Arrays). Les données sont stockées dans des buffers WASM typés — il n'y a pas de hooks de cycle de vie sur les composants.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| `options.name` | `string` | Nom de composant unique |
| `options.schema` | `S` | Champs et types WASM (`Types.f32`, `Types.i32`, etc.) |

**Retourne:** `ComponentDefinition<S, N>` — définition à référencer dans les prefabs et requêtes.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";

export const Health = defineComponent({
  name: "Health",
  schema: {
    hp: Types.f32,
    maxHp: Types.f32,
  },
});
```

### Types

**Signature:**
```ts check
import { Types } from "@gwenjs/core";

type Listed =
  | "f32"
  | "f64"
  | "i32"
  | "i64"
  | "u32"
  | "u64"
  | "bool"
  | "string"
  | "persistentString"
  | "vec2"
  | "vec3"
  | "vec4"
  | "quat"
  | "color"
  | "entity";

// `true` only when `Types` holds exactly these keys: an extra or a missing key fails to compile.
type SameKeys = [Exclude<keyof typeof Types, Listed>, Exclude<Listed, keyof typeof Types>] extends [
  never,
  never,
]
  ? true
  : false;
const sameKeys: SameKeys = true;
```

**Description.** Constantes de type pour définir des schémas de composants. Clés : `f32`, `f64`, `i32`, `i64`, `u32`, `u64`, `bool`, `string`, `persistentString`, `vec2`, `vec3`, `vec4`, `quat`, `color`, `entity`.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";

export const Spawner = defineComponent({
  name: "Spawner",
  schema: {
    position: Types.f32,
    count: Types.i32,
  },
});
```

### createLogger(tag, options?)

**Signature:**
```ts check
import { createLogger, type CreateLoggerOptions, type IGwenLogger } from "@gwenjs/core";

const check: (tag: string, options?: CreateLoggerOptions) => IGwenLogger = createLogger;
```

**Description.** Crée un journal autonome pour `tag`. Le niveau minimum par défaut est `warn` : `debug` et `info` ne sont pas remis. Le provider par défaut écrit sur la console.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| tag | `string` | Étiquette du journal |
| options.minLevel | `'debug' \| 'info' \| 'warn' \| 'error'` | Niveau minimum remis. Défaut : `'warn'` |
| options.providers | `readonly IGwenLogProvider[]` | Destinations. Défaut : un provider console. `[]` ne remet rien |
| options.getFrame | `() => number` | Quand il est présent, chaque entrée inclut `frame`. `0` est conservé |

**Retourne:** `IGwenLogger` — avec des méthodes: `.info()`, `.warn()`, `.error()`, `.debug()`

**Exemple:**
```ts check
import { createLogger } from "@gwenjs/core";

const log = createLogger("Player");
log.warn("Player spawned");
```

### CoreErrorCodes

**Signature:**
```ts check
import { CoreErrorCodes } from "@gwenjs/core";

// Each key maps to its code, prefixed with `CORE:`.
const outside: "CORE:OUTSIDE_ENGINE_CONTEXT" = CoreErrorCodes.OUTSIDE_ENGINE_CONTEXT;
const hookName: "CORE:HOOK_NAME_INVALID" = CoreErrorCodes.HOOK_NAME_INVALID;
```

**Description.** Objet des codes d'erreur levés par le moteur principal. Chaque valeur est sa clé préfixée par `CORE:`.

### watchPause(scope, fn)

**Signature:**
```ts check
import { watchPause } from "@gwenjs/core";
import type { IGwenScope } from "@gwenjs/schema";

const check: (scope: IGwenScope, fn: (paused: boolean) => void) => () => void = watchPause;
```

**Description.** Pour les auteurs de plugins. La fonction appelle `fn` avec la réponse « `scope` est en pause », tout de suite puis à chaque changement, jamais deux fois la même réponse de suite. Un `scope.state` qui vaut `covered` ou `asleep` ne dit rien d'une pause, et cette fonction la dit. Ce qui compte : un `pause()` du jeu, le pool d'un acteur, la pause d'un acteur pour un état de son `useStates()`, et une scène qui met ses systèmes en pause pendant qu'elle entre. Une scène modale et une scène endormie ne comptent pas : lisez `scope.state` pour elles. Une fois le scope terminé, `fn` n'est plus appelée. Une `fn` qui lève dès le premier appel n'est pas gardée, et l'appelant reçoit l'erreur. Une erreur plus tard part sur le bus d'erreurs en `CORE:PLUGIN_RUNTIME_ERROR`, et les autres observateurs sont quand même appelés. Un scope que GWEN n'a pas créé reçoit `scope.state === "dormant"` tout de suite, puis suit son `onStateChange` sur `active` et `dormant` seulement. Sa fin n'est pas vérifiée, même au premier appel, et une erreur plus tard part chez celui qui appelle ses écouteurs, pas sur le bus d'erreurs.

**Retourne:** `() => void` — arrête les appels.

**Exemple:**
```ts run
import assert from "node:assert/strict";
import { watchPause } from "@gwenjs/core";
import { defineSystem } from "@gwenjs/core/system";
import { getCurrentScope } from "@gwenjs/kit";

const heard: boolean[] = [];
let pause = () => {};
let resume = () => {};
const Watcher = defineSystem("DocsApiWatchPause", () => {
  const scope = getCurrentScope();
  assert.ok(scope);
  scope.onCleanup(watchPause(scope, (paused) => heard.push(paused)));
  pause = () => scope.pause();
  resume = () => scope.resume();
});
await engine.use(Watcher());

pause();
pause();
resume();
assert.deepEqual(heard, [false, true, false]);
```

## Systèmes

**Utilisation :**
```ts check
import { defineSystem, onUpdate, onBeforeUpdate, onAfterUpdate, onRender } from "@gwenjs/core/system";
import {
  useQuery,
  useService,
  useWasmModule,
  useComponentLookup,
  useComponent,
} from "@gwenjs/core/system";
```

### defineSystem(setup)

**Signature:**
```ts check
import { defineSystem, type DiscoverablePlugin } from "@gwenjs/core/system";

const check: {
  <Args extends unknown[]>(setup: (...args: Args) => void): (...args: Args) => DiscoverablePlugin;
  <Args extends unknown[]>(
    name: string,
    setup: (...args: Args) => void,
  ): (...args: Args) => DiscoverablePlugin;
} = defineSystem;
```

**Description.** Définit un système qui s'exécute une fois lors de l'initialisation. Utilisez les hooks de cycle de vie et les requêtes à l'intérieur de setup.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| `name` | `string` | Nom du système (optionnel, injecté automatiquement par le plugin Vite) |
| `setup` | `function` | Fonction de setup appelée une fois à l'initialisation |

**Retourne:** une factory `(...args) => DiscoverablePlugin`. Appelez-la pour obtenir le plugin à enregistrer dans une scène.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Transform = defineComponent({
  name: "DocsFrApiMovePos",
  schema: { x: Types.f32, y: Types.f32 },
});
const Velocity = defineComponent({
  name: "DocsFrApiMoveVel",
  schema: { x: Types.f32, y: Types.f32 },
});

export const MovementSystem = defineSystem(() => {
  const query = useQuery([Transform, Velocity]);
  onUpdate((dt) => {
    for (const chunk of query) {
      const pos = chunk.get(Transform);
      const vel = chunk.get(Velocity);
      for (let row = 0; row < chunk.count; row += 1) {
        pos.x[row] = (pos.x[row] ?? 0) + (vel.x[row] ?? 0) * dt;
      }
    }
  });
});
```

### useQuery(components)

**Signature:**
```ts check
import { useQuery, type ComponentDef, type Query } from "@gwenjs/core/system";

const check: <const C extends readonly ComponentDef[]>(components: C) => Query<C> = useQuery;
```

**Description.** Crée une requête qui itère les chunks d'entités ayant les composants spécifiés. Un changement structurel pendant une boucle de chunks (création, destruction, ajout, retrait, ou bascule de dormance) s'applique à la fermeture de la boucle la plus extérieure. Une factory d'acteur et son `onStart` l'attendent aussi, comme la transformation d'un appel `place*` ou de `useChildren().add` (`at`, `rotation`, `scale`, `parent`) et un `moveTo` sur une entité qui n'existe pas encore ; d'ici là, lire `api` d'un handle `placeActor` ou `useChildren().add` lève [`CORE:ACTOR_SPAWN_PENDING`](/fr/api/errors#core-actor-spawn-pending). Les écritures de champs et un ajout sur place d'un composant déjà présent s'appliquent tout de suite. `each()` reste immédiat et itère un accesseur par entité correspondante.

L'itération saute les entités dormantes d'un pool d'acteurs (relâchées et pas encore réacquises). Leurs composants restent attachés.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| components | `ComponentDef[]` | Composants à requêter |

**Retourne:** `Query` — un itérable de chunks. `first()`, `find(test)` et `some(test)` s'arrêtent à la première entité correspondante (voir [Trouver une entité](/fr/essentials/systems#trouver-une-entite)). `each()` retourne les entités correspondantes.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsFrApiEnemyPos",
  schema: { x: Types.f32, y: Types.f32 },
});
const EnemyTag = defineComponent({
  name: "DocsFrApiEnemyTag",
  schema: { tag: Types.u32 },
});

export const NudgeEnemies = defineSystem(() => {
  const enemies = useQuery([Position, EnemyTag]);

  onUpdate(() => {
    for (const chunk of enemies) {
      const pos = chunk.get(Position);
      for (let row = 0; row < chunk.count; row += 1) {
        pos.x[row] = (pos.x[row] ?? 0) + 1;
      }
    }
  });
});
```

### useService(key)

**Signature:**
```ts check
import type { GwenProvides } from "@gwenjs/core";
import { useService } from "@gwenjs/core/system";

const check: <K extends keyof GwenProvides>(key: K) => GwenProvides[K] = useService;
```

**Description.** Retourne un service enregistré par un plugin.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| key | `K extends keyof GwenProvides` | Nom du service |

**Retourne:** `GwenProvides[K]` — l'instance du service.

**Exemple:**
```ts check
import { defineSystem, useService } from "@gwenjs/core/system";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics: { gravity: number };
  }
}

export const Gravity = defineSystem(() => {
  const physics = useService("physics");
  const gravity: number = physics.gravity;
});
```

### useWasmModule(name)

**Signature:**
```ts check
import type { GwenWasmModules, WasmModuleHandle } from "@gwenjs/core";
import { useWasmModule } from "@gwenjs/core/system";

const check: <K extends keyof GwenWasmModules>(
  name: K,
) => WasmModuleHandle<GwenWasmModules[K]> = useWasmModule;
```

**Description.** Retourne un module WASM chargé par un plugin.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| name | `K extends keyof GwenWasmModules` | Nom du module WASM |

**Retourne:** `WasmModuleHandle<GwenWasmModules[K]>` — le gestionnaire du module WASM.

### useComponentLookup(def)

**Signature :**
```ts check
import {
  useComponentLookup,
  type ChunkColumns,
  type ComponentDef,
  type ComponentLookup,
} from "@gwenjs/core/system";

const check: <D extends ComponentDef>(def: D) => ComponentLookup<D> = useComponentLookup;

type Shape<D extends ComponentDef> = {
  locate(index: number, generation: number): number;
  readonly columns: ChunkColumns<D>;
};
const same = <D extends ComponentDef>(lookup: ComponentLookup<D>): Shape<D> => lookup;
```

**Description.** Résout une référence d'entité (un champ `Types.entity`) en une ligne de `def`, sans allocation. `locate(index, generation)` retourne la ligne de l'entité éveillée dans son chunk, ou `-1` pour une entité détruite, une ancienne génération, une entité sans le composant, une entité dormante, un index au-delà de `engine.maxEntities` et la référence NULL. `columns` contient les vues de colonnes du chunk du dernier `locate` qui a trouvé une ligne : lisez-le juste après `locate` et ne le gardez pas au-delà du `locate` suivant. Un `locate` qui retourne `-1` laisse `columns` tel quel. Dans un build dev, lire `columns` lève `CORE:COMPONENT_LOOKUP_STALE` après un changement structurel depuis le dernier `locate` qui a trouvé une ligne (voir [CORE:COMPONENT_LOOKUP_STALE](/fr/api/errors#core-component-lookup-stale) pour ce qui compte). Un `locate` qui reconstruit l'index peut détacher les vues prises avant lui : reprenez `chunk.get(Def)` après lui, comme dans l'exemple. Un index par moteur et par composant sert tous les lookups de ce composant. Voir le [guide des systèmes](/fr/essentials/systems#suivre-une-autre-entite-avec-usecomponentlookup).

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| def | `ComponentDef` | Composant dans lequel chercher les entités |

**Retourne:** `ComponentLookup<D>` — un curseur sur les chunks de `def`.

**Lève:** `CORE:OUTSIDE_ENGINE_CONTEXT` si l'appel est hors d'un contexte moteur. `lookup.columns` lève `CORE:COMPONENT_LOOKUP_STALE` en dev.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useComponentLookup, useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsFrApiLookupPos",
  schema: { x: Types.f32, y: Types.f32 },
});
const Follower = defineComponent({
  name: "DocsFrApiLookupFollower",
  schema: { target: Types.entity },
});

export const FollowSystem = defineSystem(() => {
  const followers = useQuery([Follower, Position]);
  const lookup = useComponentLookup(Position);
  onUpdate(() => {
    for (const chunk of followers) {
      for (let row = 0; row < chunk.count; row++) {
        const refs = chunk.get(Follower).target;
        const at = lookup.locate(refs.index[row] ?? 4294967295, refs.generation[row] ?? 4294967295);
        if (at < 0) continue;
        const pos = chunk.get(Position);
        pos.x[row] = lookup.columns.x[at] ?? 0;
      }
    }
  });
});
```

### useComponent(def) / useComponent(entityId, def)

**Signature:**
```ts check
import type { EntityId, GwenEngine, InferComponent } from "@gwenjs/core";
import { useComponent, type ComponentDef, type ComponentHandle } from "@gwenjs/core/system";

interface UseComponentSignature {
  <D extends ComponentDef>(def: D): ComponentHandle<D>;
  <D extends ComponentDef>(entityId: EntityId, def: D, engine?: GwenEngine): ComponentHandle<D>;
}
const check: UseComponentSignature = useComponent;

type Handle<D extends ComponentDef> = InferComponent<D> & {
  $set(patch: Partial<InferComponent<D>>): void;
};
const same = <D extends ComponentDef>(handle: ComponentHandle<D>): Handle<D> => handle;
```

**Description.** Retourne un handle live sur un composant. `useComponent(def)` cible l'entité de l'acteur courant et doit être appelé pendant la factory de l'acteur (phase de setup) ; hors d'une factory `defineActor()`, il lève `CORE:OUTSIDE_ACTOR_CONTEXT`. `useComponent(entityId, def)` cible n'importe quelle entité et fonctionne dans les systèmes et les acteurs. Les deux formes retournent le même type `ComponentHandle`. Les lectures et écritures de champs sont transmises directement à l'ECS.

`useComponent` est le chemin par entité. Les deux formes émettent `CORE:QUERY_PER_ENTITY_PATH` une fois par moteur quand elles sont appelées pendant `onBeforeUpdate`, `onUpdate` ou `onAfterUpdate`. Cela inclut `useComponent(def)` dans une factory d'acteur lancée depuis un hook d'update de système, et un appel depuis le hook d'update d'un plugin. Préférez une boucle de chunks dans le code chaud.

**Retourne:** `ComponentHandle<D>` — handle exposant les champs du composant directement (ex. `health.hp`, pas `health.value.hp`).

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, onStart } from "@gwenjs/core/actor";
import { defineSystem, onUpdate, useComponent, useQuery } from "@gwenjs/core/system";

const Health = defineComponent({
  name: "DocsApiUseComponentHealth",
  schema: { hp: Types.f32 },
});
const PlayerPrefab = definePrefab([{ def: Health, defaults: { hp: 100 } }]);

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const health = useComponent(Health);
  onStart(() => {
    console.log("hp:", health.hp);
  });
});

export const HealthSystem = defineSystem(() => {
  const query = useQuery([Health]);
  onUpdate(() => {
    for (const chunk of query) {
      for (let row = 0; row < chunk.count; row++) {
        const id = chunk.entityId(row);
        console.log("hp:", useComponent(id, Health).hp);
      }
    }
  });
});
```

## Acteurs

**Utilisation :**
```ts check
import { defineActor, onStart, onDestroy } from "@gwenjs/core/actor";
import { onUpdate, onBeforeUpdate, onAfterUpdate, onRender } from "@gwenjs/core/system";
import { definePrefab, useActor, usePrefab } from "@gwenjs/core/actor";
import {
  useTransform,
  defineLayout,
  useLayout,
  placeActor,
  placeGroup,
  placePrefab,
  useSelf,
  useStates,
  defineTrait,
  useTrait,
  useTraitOf,
} from "@gwenjs/core/actor";
```

### defineActor(prefab, factory)

**Signature:**
```ts check
import { defineActor, type ActorDefinition, type PrefabDefinition } from "@gwenjs/core/actor";
import type { ComponentDef } from "@gwenjs/core/system";

type FactoryProps<F extends () => unknown> = Parameters<F> extends [] ? void : Parameters<F>[0];
// `OneArg`, `BarePrefab` et `BareOnly` écartent les appels `<Props, PublicAPI>` des surcharges `<PublicAPI>`.
const oneArg: unique symbol = Symbol();
interface OneArg {
  readonly [oneArg]: true;
}
type BarePrefab<G> = [keyof G] extends [typeof oneArg]
  ? PrefabDefinition<readonly ComponentDef[]>
  : never;
type BareOnly<G> = [keyof G] extends [typeof oneArg] ? unknown : never;
// Les arguments sans préfabriqué. Le type de `options` est écrit sur place.
type ActorArgs<F, Props, PublicAPI> =
  | [factory: F, options?: { deps?: ActorDefinition<unknown, unknown>[] }]
  | [name: string, factory: F, options?: { deps?: ActorDefinition<unknown, unknown>[] }];

// Le type du paramètre `options` n'est pas exporté : il est omis de ce contrôle.
interface DefineActorSignature {
  <
    PublicAPI,
    _G extends OneArg = OneArg,
    F extends () => unknown = () => PublicAPI,
  >(
    ...args: ActorArgs<F & (() => PublicAPI) & BareOnly<_G>, FactoryProps<F>, PublicAPI>
  ): ActorDefinition<FactoryProps<F>, PublicAPI>;
  <Props, PublicAPI>(
    ...args: ActorArgs<(props: Props) => PublicAPI, Props, PublicAPI>
  ): ActorDefinition<Props, PublicAPI>;
  <E extends readonly ComponentDef[], P, P2 extends P, PublicAPI>(
    prefab: PrefabDefinition<E, P>,
    factory: [P] extends [void] ? never : (props: P2) => PublicAPI,
  ): ActorDefinition<P2, PublicAPI>;
  <E extends readonly ComponentDef[], P, P2 extends P, PublicAPI>(
    name: string,
    prefab: PrefabDefinition<E, P>,
    factory: [P] extends [void] ? never : (props: P2) => PublicAPI,
  ): ActorDefinition<P2, PublicAPI>;
  <
    PublicAPI,
    _G extends OneArg = OneArg,
    F extends () => unknown = () => PublicAPI,
  >(
    prefab: BarePrefab<_G>,
    factory: F & (() => PublicAPI),
  ): ActorDefinition<FactoryProps<F>, PublicAPI>;
  <Props, PublicAPI>(
    prefab: PrefabDefinition<readonly ComponentDef[]>,
    factory: (props: Props) => PublicAPI,
  ): ActorDefinition<Props, PublicAPI>;
  <E extends readonly ComponentDef[], P, P2 extends P, PublicAPI>(
    prefab: PrefabDefinition<E, P>,
    factory: [P] extends [void] ? never : (props: P2) => PublicAPI,
  ): ActorDefinition<P2, PublicAPI>;
  <
    PublicAPI,
    _G extends OneArg = OneArg,
    F extends () => unknown = () => PublicAPI,
  >(
    name: string,
    prefab: BarePrefab<_G>,
    factory: F & (() => PublicAPI),
  ): ActorDefinition<FactoryProps<F>, PublicAPI>;
  <Props, PublicAPI>(
    name: string,
    prefab: PrefabDefinition<readonly ComponentDef[]>,
    factory: (props: Props) => PublicAPI,
  ): ActorDefinition<Props, PublicAPI>;
}

const check: DefineActorSignature = defineActor;
```

**Description.** Définit un acteur — un modèle d'entité avec des hooks de cycle de vie et une API publique. La `factory` s'exécute une fois par instance générée ; les hooks de cycle de vie (`onStart`, `onUpdate`, `onDestroy`) sont enregistrés à l'intérieur. L'objet retourné devient l'API publique de l'acteur.

`defineActor([name,] factory, options?)` se passe de préfabriqué. Son entité porte un seul composant caché, commun à tous ces acteurs, pour qu'un retour au pool ou une scène `keepAlive` endormie puisse l'endormir. Il prend un des 128 identifiants de type de composant, au premier spawn. Le service d'introspection ne le liste pas. Un préfabriqué sert quand des entités partagent une disposition de composants, quand des requêtes doivent les trouver par composant, ou quand son `init` écrit les props du spawn avant que l'entité existe. La forme sans nom avec `init` figure deux fois : TypeScript rapporte un appel refusé sur la dernière signature qui prend autant d'arguments.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| `name` | `string` | Premier argument facultatif. Nom de l'acteur pour le débogage |
| `prefab` | `PrefabDefinition` | Optionnel. Ensemble de composants et valeurs par défaut, défini avec `definePrefab()` |
| `factory` | `() => PublicAPI` ou `(props: Props) => PublicAPI` | Exécutée une fois par spawn — enregistrez les hooks ici, retournez l'API publique. Prenez `props` pour typer le premier argument de `spawn(props, place?)`. Avec un prefab qui a un `init`, `props` est le type que prend `init` : aucune annotation n'est nécessaire. Un `props` annoté peut ajouter des champs (un callback, par exemple) : `spawn()` prend le type annoté |
| `options` | `DefineActorOptions<Props, PublicAPI>` | Facultatif. `{ deps: [...] }` déclare les dépendances vers des acteurs enfants |

**Retourne:** `ActorDefinition<Props, PublicAPI>` — `Props` est le type des props de l'`init` du prefab, `{} | null | undefined` quand `init` n'en déclare aucune. Sans préfabriqué ou sans `init`, c'est le type du paramètre de la factory, ou `void` quand elle n'en a pas : `spawn(place?)` ne prend alors que l'emplacement. Utilisez son `plugin` pour installer l'acteur, et `useActor(definition).spawn(props, place?)` / `.despawn()` pour spawner et despawner des instances.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, onDestroy, onStart, useActor } from "@gwenjs/core/actor";
import { useComponent } from "@gwenjs/core/system";
import { defineSystem } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsFrApiActorPos",
  schema: { x: Types.f32, y: Types.f32 },
});
const Health = defineComponent({
  name: "DocsFrApiActorHealth",
  schema: { hp: Types.f32 },
});

const EnemyPrefab = definePrefab([
  { def: Position, defaults: { x: 0, y: 0 } },
  { def: Health, defaults: { hp: 100 } },
]);

export const EnemyActor = defineActor(EnemyPrefab, (props: { hp: number }) => {
  const health = useComponent(Health);
  onStart(() => {
    health.hp = props.hp;
  });
  onDestroy(() => {
    console.log("Enemy détruit");
  });
  return {
    takeDamage: (n: number) => {
      health.hp -= n;
    },
  };
});

export const SpawnSystem = defineSystem(() => {
  const enemies = useActor(EnemyActor);
  const id = enemies.spawn({ hp: 50 });
  enemies.despawn(id);
});
```

Enregistrez l'acteur avec `engine.use(EnemyActor.plugin)` avant la scène. `spawn()` dans une factory `defineScene()` lève `CORE:ACTOR_PLUGIN_NOT_READY`. Le système ci-dessus est l'appel qui passe le contrôle de types.

### useActor(ActorDef)

**Signature:**
```ts check
import { useActor, type ActorDefinition, type ActorHandle } from "@gwenjs/core/actor";

const check: <Props, PublicAPI>(
  def: ActorDefinition<Props, PublicAPI>,
) => ActorHandle<Props, PublicAPI> & (PublicAPI extends void ? unknown : PublicAPI) = useActor;
```

**Description.** Retourne un handle typé pour spawner, despawner et accéder aux instances d'un acteur. Doit être appelé pendant la phase de setup d'un système ou d'un acteur (pas dans les callbacks de cycle de vie). `spawn(props, place?)`, ou `spawn(place?)` sans `init` ni paramètre de factory, écrit l'emplacement avant la factory. `spawnOnce()` ne prend pas d'emplacement. Voir [Générer à un emplacement](/fr/essentials/actors#generer-a-un-emplacement).

**L'emplacement.** `SpawnPlace` est un type exporté par `@gwenjs/core` et `@gwenjs/core/actor`. Il porte `at`, `rotation`, `scale` et `parent`, tous facultatifs.

**Retourne:** `ActorHandle` — objet avec `spawn`, `despawn`, `despawnAll`, `count`, `get`, `getAll`, `spawnOnce`. Implémente `Iterable<PublicAPI>` — supporte `for...of` directement. Il porte aussi les méthodes de l'API publique : `useActor(def).takeDamage(10)` appelle l'API publique de la première instance vivante. `count`, `get`, `getAll` et l'itérateur sautent un acteur que son pool a relâché ou dont le scope a été mis en pause.

**Lève:** `GwenActorError` [`CORE:ACTOR_SPAWN_AFTER_SCOPE_END`](/fr/api/errors#core-actor-spawn-after-scope-end) depuis `spawn()` et `spawnOnce()` quand la portée qui a créé la poignée a été disposée (`reason` `"disposed"`) ou pendant que sa scène conservée dort (`reason` `"asleep"`). Le message nomme la portée. Rien n'est créé. Une poignée créée sans portée n'est jamais refusée. `spawn()` lève aussi [`CORE:INVALID_PARENT`](/fr/api/errors#core-invalid-parent) quand le parent de l'emplacement ne peut pas prendre l'entité.

### useActorQuery(def, query)

**Signature:**
```ts check
import type { EntityId } from "@gwenjs/core";
import { useActorQuery, type ActorDefinition } from "@gwenjs/core/actor";

const check: <P, A>(
  def: ActorDefinition<P, A>,
  query: Iterable<{ readonly id: EntityId }>,
) => Iterable<A> = useActorQuery;
```

**Description.** Retourne un itérable paresseux sur les APIs publiques des instances d'acteur dont l'entité sous-jacente est présente dans `query`. Réévalué à chaque `for...of` — reflète l'état ECS en temps réel. Aucun tableau intermédiaire n'est alloué.

À utiliser avec `useQuery` de `@gwenjs/core/system` pour filtrer par composant :

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActorQuery } from "@gwenjs/core/actor";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const InRangeTag = defineComponent({
  name: "DocsFrApiQueryInRange",
  schema: { tag: Types.u32 },
});
const EnemyPrefab = definePrefab([{ def: InRangeTag, defaults: { tag: 1 } }]);
const EnemyActor = defineActor(EnemyPrefab, () => ({
  takeDamage: (n: number) => n,
}));

export const RangeSystem = defineSystem(() => {
  const inRange = useQuery([InRangeTag]);
  const nearby = useActorQuery(EnemyActor, inRange.each());

  onUpdate(() => {
    for (const enemy of nearby) {
      enemy.takeDamage(10);
    }
  });
});
```

**Paramètres:**
| Param | Type | Description |
|---|---|---|
| `def` | `ActorDefinition<P, A>` | Définition d'acteur produite par `defineActor` |
| `query` | `Iterable<{ readonly id: EntityId }>` | Tout itérable exposant des IDs d'entité — typiquement `query.each()` de `useQuery` |

**Retourne:** `Iterable<A>` — paresseux. Les entités présentes dans `query` sans instance d'acteur vivante sont silencieusement ignorées.

**Lève:** `GwenContextError` `CORE:OUTSIDE_ENGINE_CONTEXT`, au nom de `useActorQuery`, quand aucun contexte moteur n'est actif. `GwenActorError` [`CORE:ACTOR_SPAWN_PENDING`](/fr/api/errors#core-actor-spawn-pending) pendant le parcours, pour une instance dont la factory attend tant qu'une boucle de chunks est ouverte dans votre code. Pendant que la boucle la plus externe exécute les factories différées, cette instance est sautée à la place.

::: tip Pourquoi accepter une query plutôt que des définitions de composants ?
`useActorQuery` appartient à `@gwenjs/core/actor` et ne dépend pas de la couche système. Accepter `query.each()` découple les deux couches et rend la fonction composable avec tout itérable exposant un `id`.
:::

### useActorLookup(def)

**Signature:**
```ts check
import { useActorLookup, type ActorDefinition, type ActorLookup } from "@gwenjs/core/actor";

const check: <P, A>(def: ActorDefinition<P, A>) => ActorLookup<A> = useActorLookup;
```

**Description.** Trouve l'acteur d'un ID d'entité, par exemple celui qu'un contact donne. Passez une définition, ou une liste : `get` est alors typé comme l'union de leurs APIs. `get(id)` est l'objet que la factory a retourné. Il vaut `undefined`, et `has(id)` vaut `false`, pour un acteur détruit, endormi (son pool l'a relâché, ou son scope a été mis en pause) ou en attente, un acteur d'une autre définition et une entité qui n'est pas un acteur. Pour une factory qui ne retourne rien, `has` vaut `true` et `get` vaut `undefined`. La recherche garde le moteur sur lequel elle est créée et n'installe aucun acteur. Voir [Trouver l'acteur d'une entité](/fr/essentials/actors#trouver-l-acteur-d-une-entite). **Lève:** `GwenContextError` `CORE:OUTSIDE_ENGINE_CONTEXT`, au nom de `useActorLookup`, quand aucun contexte moteur n'est actif.

### defineTrait(name)

**Signature:**
```ts check
import { defineTrait, type Trait } from "@gwenjs/core/actor";

const check: <T extends object>(name: string) => Trait<T> = defineTrait;
```

**Description.** Déclare un trait : une chose qu'un acteur sait faire. Exportez-le d'un module que les acteurs et leurs lecteurs importent. Deux appels avec le même nom donnent deux traits : le nom ne sert qu'aux messages. Un trait que personne n'utilise quitte le bundle. Voir [Les traits](/fr/essentials/actors#les-traits).

### useTrait(trait, impl)

**Signature:**
```ts check
import { useTrait, type Trait } from "@gwenjs/core/actor";

const check: <T extends object>(trait: Trait<T>, impl: NoInfer<T>) => void = useTrait;
```

**Description.** Dit que l'acteur dont la factory s'exécute a `trait`. `impl` a le type du trait. Un second appel avec le même trait remplace le premier. **Lève:** `GwenContextError` `CORE:OUTSIDE_ACTOR_CONTEXT`, au nom de `useTrait`, hors d'une factory d'acteur, dans les `enter` et `exit` d'un état de `useStates()` aussi.

### useTraitOf(trait)

**Signature:**
```ts check
import { useTraitOf, type Trait } from "@gwenjs/core/actor";
import type { EntityId } from "@gwenjs/schema";

const check: <T extends object>(trait: Trait<T>) => (entity: EntityId) => T | undefined =
  useTraitOf;
```

**Description.** Retourne un lecteur : il donne l'objet que l'acteur d'un ID d'entité a passé à `useTrait`. Il vaut `undefined` pour un acteur sans le trait, une entité qui n'est pas un acteur, et un acteur détruit, endormi (son pool l'a relâché, ou son scope a été mis en pause) ou en attente. Pendant que ses `onDestroy` et `onCleanup` s'exécutent, l'acteur répond encore. Le lecteur garde le moteur sur lequel il est créé, et une lecture n'alloue rien. **Lève:** `GwenContextError` `CORE:OUTSIDE_ENGINE_CONTEXT`, au nom de `useTraitOf`, quand aucun contexte moteur n'est actif.

### usePrefab(PrefabDef)

**Signature:**
```ts check
import {
  usePrefab,
  type PrefabDefinition,
  type PrefabHandle,
} from "@gwenjs/core/actor";
import type { ComponentDef } from "@gwenjs/core/system";

const check: <E extends readonly ComponentDef[], P>(
  prefabDef: PrefabDefinition<E, P>,
) => PrefabHandle<E, P> = usePrefab;
```

**Description.** Retourne un handle qui génère et détruit les entités d'un prefab, sans comportement d'acteur. `spawn(props, place?)` crée une entité comme le spawn d'un acteur : l'`init` du prefab reçoit les props, chaque composant garde les valeurs par défaut qu'`init` n'a pas écrites, `set.at` fixe la pose de spawn, l'emplacement l'emporte champ par champ, et l'`EntityId` est retourné. Un prefab sans `init` ne prend que l'emplacement : `spawn(place?)`. Un `init` qui ne déclare aucune prop prend `spawn(undefined, place)`. La portée qui a créé la poignée possède les entités et les détruit quand elle se termine ; une poignée créée hors de toute portée ne possède rien. `despawn(id)` détruit une entité. Appelez-la pendant le setup, dans un contexte moteur.

**Retourne:** `PrefabHandle` — objet avec `spawn(props, place?)` et `despawn(id)`.

**Lève:** `GwenContextError` `CORE:OUTSIDE_ENGINE_CONTEXT`, au nom de `usePrefab`, quand aucun contexte moteur n'est actif. `GwenActorError` [`CORE:ACTOR_SPAWN_AFTER_SCOPE_END`](/fr/api/errors#core-actor-spawn-after-scope-end) depuis `spawn()` quand la portée qui a créé la poignée a été disposée ou dort. `useChildren().add()` lève le même code une fois l'acteur parent détruit. `spawn()` lève aussi [`CORE:SCENE_SPAWN_IN_FACTORY`](/fr/api/errors#core-scene-spawn-in-factory) dans une factory de scène (générez depuis `onEnter`), [`CORE:PREFAB_SET_UNKNOWN_COMPONENT`](/fr/api/errors#core-prefab-set-unknown-component) quand `init` écrit un composant que le prefab ne porte pas, [`CORE:PREFAB_INIT_ASYNC`](/fr/api/errors#core-prefab-init-async) quand `init` n'est pas synchrone, et [`CORE:INVALID_PARENT`](/fr/api/errors#core-invalid-parent) quand le parent de l'emplacement ne peut pas prendre l'entité.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { definePrefab, usePrefab } from "@gwenjs/core/actor";
import { defineSystem } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsFrApiPrefabPos",
  schema: { x: Types.f32, y: Types.f32 },
});
const BulletPrefab = definePrefab([Position], {
  init: (p: { x: number }, set) => set(Position, { x: p.x }),
});

export const FireSystem = defineSystem(() => {
  const bullets = usePrefab(BulletPrefab);
  const bullet = bullets.spawn({ x: 10 }, { at: [10, 0] });
  bullets.despawn(bullet);
});
```

### placeActor(actorDef, options?)

**Signature:**
```ts check
import { placeActor, type ActorDefinition, type PlaceHandle } from "@gwenjs/core/actor";

// Non exporté : la forme de PlaceOptions, telle que le moteur la définit.
interface PlaceOptions<Props> {
  at?: [number, number] | [number, number, number];
  rotation?: number;
  scale?: number | [number, number];
  parent?: PlaceHandle<unknown>;
  props?: Props;
}

const check: <Props, API>(
  actorDef: ActorDefinition<Props, API>,
  options?: PlaceOptions<Props>,
) => PlaceHandle<API> = placeActor;
```

**Description.** Génère un acteur depuis une factory `defineLayout()` et retourne un handle vers lui. Avec `useLayout({ chunkSize })`, le spawn est enregistré et s'exécute plus tard : lisez le handle une fois `load()` résolu. La pose est écrite avant la factory de l'acteur. Un `at` ou un `rotation` explicite l'emporte sur `set.at`, champ par champ. Sans eux, `set.at` reste. `useChildren().add(ActorDef, options)` suit la même règle.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| actorDef | `ActorDefinition<Props, API>` | Définition d'acteur produite par `defineActor` |
| options | `PlaceOptions<Props>` | `at`, `rotation`, `scale`, `parent`, et `props` transmis à l'acteur |

**Retourne:** `PlaceHandle<API>` — `entityId`, `api` (l'API publique de l'acteur), `moveTo(pos)` et `despawn()`.

**Lève:** `GwenContextError` `CORE:OUTSIDE_LAYOUT_CONTEXT` quand l'appel a lieu hors d'une factory `defineLayout()`.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, defineLayout, definePrefab, placeActor } from "@gwenjs/core/actor";

const Health = defineComponent({ name: "DocsFrApiPlaceHealth", schema: { hp: Types.f32 } });
const EnemyPrefab = definePrefab([{ def: Health, defaults: { hp: 100 } }]);
const EnemyActor = defineActor(EnemyPrefab, (props: { hp: number }) => ({ hp: props.hp }));

export const GameLayout = defineLayout(() => {
  const enemy = placeActor(EnemyActor, { at: [100, 50], props: { hp: 50 } });
  return { enemy };
});
```

### placePrefab(prefabDef, options?)

**Signature:**
```ts check
import {
  placePrefab,
  type PlaceHandle,
  type PrefabDefinition,
} from "@gwenjs/core/actor";
import type { ComponentDef } from "@gwenjs/core/system";

// Non exporté : la forme de PlaceOptions, telle que le moteur la définit.
interface PlaceOptions<Props> {
  at?: [number, number] | [number, number, number];
  rotation?: number;
  scale?: number | [number, number];
  parent?: PlaceHandle<unknown>;
  props?: Props;
}

const check: <E extends readonly ComponentDef[], P>(
  prefabDef: PrefabDefinition<E, P>,
  options?: PlaceOptions<NoInfer<P>>,
) => PlaceHandle<void> = placePrefab;
```

**Description.** Génère une entité prefab depuis une factory `defineLayout()`. Il exécute l'`init` du prefab avec `options.props` avant que l'entité existe, donc `props` a le type que prend `init`. Un prefab sans `init` ne prend pas de `props` et reçoit ses valeurs par défaut. La pose est écrite après les lignes. Un `at` ou un `rotation` explicite l'emporte sur `set.at`, champ par champ. Sans eux, `set.at` reste. Sans les deux, l'entité est en `0, 0`. Un spawn qui échoue ne laisse aucune entité.

**Retourne:** `PlaceHandle<void>` — `api` vaut `void` pour un prefab.

**Lève:** `GwenContextError` `CORE:OUTSIDE_LAYOUT_CONTEXT` quand l'appel a lieu hors d'une factory `defineLayout()`. Depuis `init` : `GwenError` `CORE:PREFAB_SET_UNKNOWN_COMPONENT` quand il écrit un composant que le prefab ne déclare pas, `CORE:PREFAB_INIT_ASYNC` quand il est asynchrone, `CORE:SPAWN_POSE_3D_UNAVAILABLE` quand `set.at3d` s'exécute sur un moteur physics2d.

### placeGroup(options?)

**Signature:**
```ts check
import { placeGroup, type PlaceHandle } from "@gwenjs/core/actor";

// Non exporté : la forme de PlaceOptions, telle que le moteur la définit.
interface PlaceOptions<Props> {
  at?: [number, number] | [number, number, number];
  rotation?: number;
  scale?: number | [number, number];
  parent?: PlaceHandle<unknown>;
  props?: Props;
}

const check: (options?: Omit<PlaceOptions<unknown>, "props">) => PlaceHandle<void> = placeGroup;
```

**Description.** Génère un groupe de transformation seule depuis une factory `defineLayout()` : une ancre virtuelle sans représentation visuelle. La signature du moteur est `placeGroup(options?: Omit<PlaceOptions<unknown>, "props">): PlaceHandle<void>`.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| options | `Omit<PlaceOptions<unknown>, "props">` | Facultatif. `at`, `rotation`, `scale` et `parent`, comme pour `placeActor`. Un groupe n'a pas de `props` |

**Retourne:** `PlaceHandle<void>` — `entityId`, `api` (`void` pour un groupe), `moveTo(pos)` et `despawn()`.

**Lève:** `GwenContextError` `CORE:OUTSIDE_LAYOUT_CONTEXT` quand l'appel a lieu hors d'une factory `defineLayout()`.

## Prefabs

### definePrefab(components, options?)

**Signature:**
```ts check
import { definePrefab, type PrefabDefinition, type PrefabOptions } from "@gwenjs/core/actor";
import type { ComponentDef } from "@gwenjs/core/system";

// La signature du moteur est générique sur les entrées : ceci l'instancie avec un seul composant.
const check: (
  entries: readonly [ComponentDef],
  options?: PrefabOptions<void, ComponentDef>,
) => PrefabDefinition<readonly [ComponentDef], void> = definePrefab;
```

**Description.** Définit un modèle d'entité réutilisable (prefab) avec des composants prédéfinis et des valeurs par défaut. Chaque entrée est un composant seul, un slot `{ def, defaults }` ou un autre prefab. Avec `options.init`, un spawn par un acteur, par `usePrefab(P).spawn(props)` ou par `placePrefab` exécute `init(props, set)` avant que l'entité existe : `set(Composant, patch)` remplace des champs de la ligne de ce composant, un champ qu'il n'écrit pas garde sa valeur par défaut. `set.row(Component)` retourne cette ligne, remplie avec les valeurs par défaut, à écrire en place. Ne gardez pas la ligne après le retour d'`init`. La factory et `onStart` lisent les valeurs écrites par `init`. `init` est synchrone. `set.at(x, y, rotation = 0)` donne à ce spawn sa position de départ 2D, rotation en radians : le transform est écrit après les lignes et avant la factory. Le dernier appel l'emporte, et sans appel ni emplacement rien n'est écrit. `set.at3d(x, y, z, rotation?)` donne à la place une pose de départ 3D, avec un quaternion unitaire comme rotation (identité par défaut), et entre `set.at` et `set.at3d` le dernier appel l'emporte. Un prefab construit sur d'autres prefabs exécute d'abord l'`init` de chaque base, dans l'ordre de la liste (une base atteinte deux fois s'exécute une fois), puis le sien. Ses props doivent inclure celles de ses bases. Un `init` qui ne déclare aucune prop, le sien ou celui d'une base, les type `{} | null | undefined` : générez avec `spawn()` ou `spawn(undefined, place)`. Une option autre que `name` et `init` est une erreur de type. `placePrefab` exécute `init` avec `options.props`. `usePrefab` ne prend aucune surcharge de champ ; un spawn d'acteur nomme l'acteur dans les messages d'`init`, `usePrefab` et `placePrefab` nomment le prefab.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| entries | `readonly unknown[]` | Composants seuls, slots `{ def, defaults }` ou prefabs, dans l'ordre |
| options | `PrefabOptions<Props, D>` | Facultatif. `{ name, init(props, set) }`. `options.name` nomme le prefab dans les messages d'erreur (`anonymous` sans nom). `init` écrit les props du spawn dans les lignes ; `set` ne prend que des composants du prefab |

**Retourne:** `PrefabDefinition<E, Props>` — définition de prefab. `Props` est le type que prend `init`, `{} | null | undefined` quand il ne déclare aucune prop, `void` sans `init`.

**Lève:** `GwenError` `CORE:INVALID_COMPONENT_TYPE` quand une entrée n'est ni un composant, ni un slot `{ def, defaults }`, ni un prefab. Au spawn : `CORE:PREFAB_SET_UNKNOWN_COMPONENT` quand `set` reçoit un composant que le prefab n'a pas ; `CORE:PREFAB_INIT_ASYNC` quand `init` rend une promesse ou que `set` est appelé après le retour d'`init` ; `CORE:SPAWN_POSE_3D_UNAVAILABLE` quand `set.at3d` s'exécute sur un moteur physics2d.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";

const Transform = defineComponent({
  name: "DocsFrApiPrefabTransform",
  schema: { x: Types.f32, y: Types.f32 },
});
const Velocity = defineComponent({
  name: "DocsFrApiPrefabVelocity",
  schema: { x: Types.f32, y: Types.f32 },
});

export const BulletPrefab = definePrefab([
  { def: Transform, defaults: { x: 0, y: 0 } },
  { def: Velocity, defaults: { x: 0, y: 0 } },
]);

// Avec `init`, `defineActor` déduit `props` : la factory n'a pas besoin d'annotation.
const BulletActor = defineActor(
  definePrefab([{ def: Transform, defaults: { x: 0, y: 0 } }], {
    init: (props: { x: number }, set) => {
      set(Transform, { x: props.x });
    },
  }),
  (props) => ({ startX: props.x }),
);
export const spawnBullet = () => useActor(BulletActor).spawn({ x: 30 });
```

## Hooks de cycle de vie

Les phases de frame `onUpdate`, `onBeforeUpdate`, `onAfterUpdate` et `onRender` s'importent depuis `@gwenjs/core/system`. Elles sont valides dans un acteur, un système et une factory de scène.

### onStart(cb)

**Signature:**
```ts check
import { onStart } from "@gwenjs/core/actor";

const check: (cb: () => void) => void = onStart;
```

**Description.** Enregistre un callback exécuté une fois, après la factory de l'acteur. Dans une boucle de chunks ouverte, il s'exécute à la fermeture de la boucle la plus externe.

**Retourne:** `void`

### onDestroy(cb)

**Signature:**
```ts check
import { onDestroy } from "@gwenjs/core/actor";

const check: (cb: () => void) => void = onDestroy;
```

**Description.** Enregistre un callback exécuté une fois quand l'acteur prend fin : à `despawn` ou `destroyEntity`, quand l'acteur qui le possède prend fin, quand la scène qui l'a demandé avec `useActor()` est quittée, à `engine.unuse()` de son plugin, et à `engine.stop()`. Un acteur en pool qui retourne dans son pool ne prend pas fin. Un callback qui lève est journalisé, et les suivants s'exécutent.

`stop()` quitte d'abord les scènes. Puis il termine chaque acteur vivant comme le fait `despawn`, ceux en pool et ceux qui dorment aussi, pendant que tous les services répondent encore. Ensuite `engine:stop` est émis. `unuse()` d'un plugin d'acteur termine de la même façon ses acteurs et leurs enfants. Un acteur créé par l'un des callbacks d'un `stop()` prend fin aussi. À `unuse()`, seul un nouvel acteur du même plugin prend fin : un acteur d'une autre définition reste. Une chaîne sans fin est coupée après 8 passes : les derniers acteurs ne reçoivent aucun callback, et `engine.errors` le signale. Un tel acteur n'exécute aucun cleanup, ceux des composables du moteur compris : ce qu'il a créé par un handle `useActor()` ou `usePrefab()` reste après un `unuse()`. La coupure ne couvre pas une chaîne qui passe par un handle `useActor()` qu'une factory détient sur son propre acteur : elle est récursive, comme avec `despawn`. Un acteur créé sur `engine:stop` ou dans le `teardown` d'un plugin peut ne recevoir aucun callback.

**Retourne:** `void`

### onUpdate(cb)

**Signature:**
```ts check
import { onUpdate } from "@gwenjs/core/system";

const check: (cb: (deltaTime: number) => void) => void = onUpdate;
```

**Description.** Enregistre un callback à exécuter à chaque frame lors de la phase de mise à jour.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| cb | `function` | Callback recevant deltaTime en secondes |

**Retourne:** `void`

**Exemple:**
```ts check
import { onUpdate } from "@gwenjs/core/system";

onUpdate((dt) => {
  console.log("Frame time:", dt);
});
```

### onBeforeUpdate(cb)

**Signature:**
```ts check
import { onBeforeUpdate } from "@gwenjs/core/system";

const check: (cb: (deltaTime: number) => void) => void = onBeforeUpdate;
```

**Description.** Enregistre un callback à exécuter avant la phase de mise à jour principale.

**Retourne:** `void`

### onAfterUpdate(cb)

**Signature:**
```ts check
import { onAfterUpdate } from "@gwenjs/core/system";

const check: (cb: (deltaTime: number) => void) => void = onAfterUpdate;
```

**Description.** Enregistre un callback à exécuter après la phase de mise à jour principale.

**Retourne:** `void`

### onRender(cb)

**Signature:**
```ts check
import { onRender } from "@gwenjs/core/system";

const check: (cb: (alpha: number) => void) => void = onRender;
```

**Description.** Enregistre un callback exécuté une fois par frame d'affichage. `alpha` vaut `1` quand `physicsHz` est `0`, et la fraction de pas restante en mode fixe.

**Retourne:** `void`

## Événements

### defineHooks(map)

**Signature:**
```ts check
import { defineHooks, type HookHandlerMap } from "@gwenjs/core";
import type { HookMapKeyErrors } from "@gwenjs/schema";

const check: <const T extends HookHandlerMap>(
  map: string extends keyof T ? T : T & HookMapKeyErrors<T>,
) => { -readonly [K in keyof T]: T[K] } = defineHooks;
```

**Description.** Déclare des hooks de jeu nommés `namespace:action`. Retourne le même objet. Une clé mal formée ou réservée au cœur lève `GwenHookNameError`. `viewport`, `camera`, `physics` et `physics3d` sont des erreurs de compilation.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| map | `HookHandlerMap` | Nom de hook vers son handler |

**Retourne:** la même carte

**Exemple:**
```ts check
import { defineHooks } from "@gwenjs/core";

export const Hooks = defineHooks({
  "player:damage": (_amount: number): void => undefined,
});
```

### emit(event, payload)

**Signature:**
```ts check
import { emit } from "@gwenjs/core";
import type { GwenRuntimeHooks, GwenUserHookName } from "@gwenjs/schema";

const check: <K extends GwenUserHookName>(
  name: K,
  ...args: Parameters<GwenRuntimeHooks[K]>
) => void = emit;
```

**Description.** Émet un événement de jeu déclaré aux écouteurs enregistrés avec [`useHook()`](#usehookevent-handler). Un espace de noms réservé (`engine`, `entity`, `scene`, `plugin`, `actor`, `prefab`, `service`) est une erreur de compilation et lève `GwenHookNameError` à l'exécution.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| event | `GwenUserHookName` | Nom de hook déclaré |
| payload | arguments du handler | Arguments de ce hook |

**Retourne:** `void`

**Exemple:**
```ts check
import { emit } from "@gwenjs/core";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    "player:damage": (amount: number) => void;
  }
}

emit("player:damage", 10);
```

### useHook(event, handler)

**Signature:**
```ts check
import { useHook } from "@gwenjs/core";
import type { GwenRuntimeHookName, GwenRuntimeHooks } from "@gwenjs/schema";

const check: <K extends GwenRuntimeHookName>(
  name: K,
  fn: GwenRuntimeHooks[K],
) => () => void = useHook;
```

**Description.** S'abonne à un hook déclaré, y compris un nom réservé comme `engine:tick`. Un nom hors de `namespace:action` lève `GwenHookNameError`. L'abonnement est retiré à la fin du scope courant.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| event | `GwenRuntimeHookName` | Nom de hook déclaré |
| handler | `GwenRuntimeHooks[K]` | Écouteur |

**Retourne:** `UnsubscribeFn`

**Exemple:**
```ts check
import { useHook } from "@gwenjs/core";

useHook("engine:tick", (dt) => {
  const _seconds: number = dt;
});
```

## Interface utilisateur et mise en page

### defineLayout(factory)

**Signature:**
```ts check
import { defineLayout, type LayoutDefinition, type PlaceHandle } from "@gwenjs/core/actor";

const check: <Refs extends Record<string, PlaceHandle<unknown>>>(
  factory: () => Refs,
) => LayoutDefinition<Refs> = defineLayout;
```

**Description.** Déclare un layout : une factory qui place des entités avec `placeActor`, `placePrefab` et `placeGroup` et retourne des handles nommés. La factory s'exécute à l'appel de `useLayout().load()`, pas avant.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| factory | `() => Refs` | Fonction synchrone qui place des entités et retourne leurs handles |

**Retourne:** `LayoutDefinition<Refs>`

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, defineLayout, definePrefab, placeActor } from "@gwenjs/core/actor";

const Score = defineComponent({ name: "DocsFrApiLayoutHud", schema: { value: Types.f32 } });
const HUDPrefab = definePrefab([{ def: Score, defaults: { value: 0 } }]);
const HUDActor = defineActor(HUDPrefab, () => ({}));

export const HUD = defineLayout(() => {
  const hud = placeActor(HUDActor, { at: [0, 0] });
  return { hud };
});
```

### useLayout(layoutDef, options?)

**Signature:**
```ts check
import {
  useLayout,
  type LayoutDefinition,
  type LayoutHandle,
  type PlaceHandle,
  type UseLayoutOptions,
} from "@gwenjs/core/actor";

const check: <Refs extends Record<string, PlaceHandle<unknown>>>(
  layoutDef: LayoutDefinition<Refs>,
  options?: UseLayoutOptions,
) => LayoutHandle<Refs> = useLayout;
```

**Description.** Retourne un handle qui charge et libère une instance d'un layout. À appeler dans un contexte moteur actif. Sans `lazy: true`, le chargement démarre aussitôt.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| layoutDef | `LayoutDefinition<Refs>` | Layout produit par `defineLayout()` |
| options.lazy | `boolean` | Différer le chargement jusqu'à l'appel de `load()`. Défaut `false` |
| options.chunkSize | `number` | Spawner au plus ce nombre d'entités par frame. Entier strictement positif. Défaut : tout spawner en une passe |

**Retourne:** `LayoutHandle<Refs>` avec `load()`, `dispose()`, `refs` et `active`.

**Lève une exception:** `GwenError` de code `CORE:INVALID_CHUNK_SIZE` si `chunkSize` n'est pas un entier strictement positif. Le message nomme la valeur. `load()` rejette avec [`CORE:ACTOR_SPAWN_AFTER_SCOPE_END`](/fr/api/errors#core-actor-spawn-after-scope-end) quand la portée qui a créé la poignée a été disposée (`reason` `"disposed"`) ou pendant qu'elle dort (`reason` `"asleep"`). Rien n'est créé et `active` reste `false`.

**Échecs (avec ou sans `chunkSize`).** Si la factory ou un appel `place*` lève une erreur, le chargement s'arrête, toutes les entités créées par le layout (y compris une entité à moitié construite) sont détruites, et `load()` est rejeté avec l'erreur d'origine, même si la destruction échoue aussi. `active` reste `false`, `refs` reste `{}`, et un `load()` ultérieur relance la factory. Avec `lazy: false`, un chargement en échec est émis sur `engine.errors` avec le code `CORE:LAYOUT_LOAD_FAILED` (niveau `error`, erreur d'origine dans `error`).

**Comportement de `chunkSize`.** La factory s'exécute une seule fois. Chaque appel `place*` enregistre son spawn. `load()` spawne les entités enregistrées dans l'ordre des appels, au plus `chunkSize` par frame, sur `engine:before-update`. Il est résolu quand la dernière est vivante, après `ceil(m / chunkSize)` frames pour `m` entités. `refs` vaut `{}` jusque-là. Lire `entityId`, `api`, `moveTo` ou `despawn` sur un handle dans la factory lève `CORE:LAYOUT_HANDLE_NOT_SPAWNED`. Un handle passé en `parent` est lu au moment du spawn : placez le parent en premier. Un second `load()` pendant le chargement retourne la même promesse. `dispose()` ou `engine.stop()` pendant le chargement arrête les spawns, détruit ce qui existe, et résout le `load()` en attente avec `active` toujours à `false`. `dispose()` arrête aussi un chargement lorsqu'il est appelé depuis un autre hook de frame ou depuis un spawn en cours ; l'entité en construction est détruite aussi. `engine.stop()` n'est jamais rejeté à cause d'un layout. Si un nettoyage échoue là où aucun appelant ne peut recevoir l'erreur (hook de frame, `engine.stop()`), elle est émise sur `engine.errors` avec le code `CORE:LAYOUT_DISPOSE_FAILED`. Voir [Layouts](/fr/essentials/layouts#spawn-progressif-avec-chunksize).

**Exemple:**
```ts check
import { defineComponent, Types, type GwenEngine } from "@gwenjs/core";
import { defineActor, defineLayout, definePrefab, placeActor, useLayout } from "@gwenjs/core/actor";

const Mood = defineComponent({ name: "DocsFrApiLayoutMood", schema: { value: Types.f32 } });
const VillagerPrefab = definePrefab([{ def: Mood, defaults: { value: 0 } }]);
const Villager = defineActor(VillagerPrefab, () => ({}));

const TownLayout = defineLayout(() => ({
  a: placeActor(Villager),
  b: placeActor(Villager),
  c: placeActor(Villager),
}));

export async function loadTown(engine: GwenEngine): Promise<void> {
  const world = useLayout(TownLayout, { lazy: true, chunkSize: 2 });
  const loading = world.load();
  await engine.advance(1 / 60); // deux entités vivantes
  await engine.advance(1 / 60); // ...
  await loading; // toutes les entités vivantes
}
```

### useEntityId(composable?)

**Signature:**
```ts check
import { useEntityId } from "@gwenjs/core/actor";

const check: (composable?: string) => bigint = useEntityId;
```

**Description.** Retourne l'identifiant ECS (`bigint`) de l'acteur en cours d'initialisation. La valeur est unique et stable pendant toute la durée de vie de l'acteur (du spawn au despawn).

Doit être appelé pendant la **phase setup** de la factory `defineActor()` — c'est-à-dire au niveau supérieur de la fonction factory, pas dans `onStart`, `onUpdate` ou d'autres callbacks.

`composable` est le nom public signalé lorsque l'appel est hors d'un acteur. Sans argument, le nom est `useEntityId`. Un composable passe son propre nom : `useEntityId("useBoxCollider")`.

**Retourne:** `bigint` — l'identifiant d'entité de l'acteur en cours de spawn.

**Lève une exception:** `GwenContextError` `CORE:OUTSIDE_ACTOR_CONTEXT` hors d'une factory `defineActor()` active. La première ligne est `[<composable>()] Called outside defineActor().` Un appel après le retour de la factory lève la même erreur, sauf dans les `enter` et `exit` d'un état `useStates()`.

### useSelf()

**Signature:**
```ts check
import { useSelf, type ActorSelf } from "@gwenjs/core/actor";

const check: () => ActorSelf = useSelf;
```

**Description.** L'acteur courant, pour se libérer ou se terminer. Appelez-le dans la factory, puis appelez `release()` depuis n'importe quel callback. Le handle garde le moteur de son acteur, et `release` peut être déstructuré.

**Retourne :** `ActorSelf`

- `id` est l'identifiant d'entité de l'acteur.
- `release(): void` rend un acteur d'un pool à la fin de la frame. Un acteur sans pool se termine tout de suite, comme `destroyEntity(id)`.
- Un second appel dans la même vie ne change rien. Une fois la vie finie, un appel ne fait rien et un build de développement avertit. Sur un moteur arrêté, rien.

Voir [Se relâcher soi-même depuis l'acteur](/fr/advanced/actor-pool#se-relacher-soi-meme-depuis-l-acteur) pour la limite d'un appel fait par un ancien code.

**Lève :** `GwenContextError` `CORE:OUTSIDE_ACTOR_CONTEXT` hors d'une factory `defineActor()` active.

### useStates()

**Signature:**
```ts check
import { useStates, type State, type States } from "@gwenjs/core/actor";

const check: <S extends string>(
  first: NoInfer<S>,
  states: { readonly [K in S]: State },
) => States<S> = useStates;
```

**Description.** Une machine à états pour l'acteur courant. Appelez-la dans la factory. Chaque vie commence dans `first`.

**Paramètres :**

- `first` : le nom du premier état.
- `states` : les états par nom. Un `State` a, en option, `enter()`, `update(dt)` et `exit()`.

**Retourne :** `States<S>`

- `current` est le nom de l'état. Il est en lecture seule.
- `go(state)` quitte l'état courant et entre dans `state`. Un nom inconnu est une erreur de type.

Un `onEnable` ou un `onDisable` créé dans `enter` finit avec son état. Un `onReset`, `onStart` ou `onDestroy` créé là ne finit pas avec lui.

Voir [Plusieurs comportements](/fr/essentials/actors#plusieurs-comportements) pour les règles et un exemple.

**Lève :** `GwenContextError` `CORE:OUTSIDE_ACTOR_CONTEXT` hors d'une factory `defineActor()` active, donc aussi dans `enter` et `exit`.

### tryUseEntityId()

**Signature:**
```ts check
import { tryUseEntityId } from "@gwenjs/core/actor";

const check: () => bigint | undefined = tryUseEntityId;
```

**Description.** Retourne l'identifiant de l'acteur dont la factory `defineActor()` est en cours. Dans un système, sans moteur, ou après le retour de la factory, elle retourne `undefined` et ne lève rien. Les `enter` et `exit` d'un état `useStates()` reçoivent l'identifiant. Après un spawn imbriqué, la factory extérieure relit son propre identifiant.

**Retourne:** `bigint` dans une factory d'acteur et dans les `enter` et `exit` d'un état, sinon `undefined`.

**Exemple :**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, tryUseEntityId } from "@gwenjs/core/actor";

const Marker = defineComponent({ name: "DocsFrApiTryIdEnemy", schema: { value: Types.f32 } });
const EnemyPrefab = definePrefab([{ def: Marker, defaults: { value: 0 } }]);

export const EnemyActor = defineActor(EnemyPrefab, () => {
  const id = tryUseEntityId();
  return { id };
});
```

**Exemple — acteur singleton (clé statique préférable) :**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";

const Marker = defineComponent({ name: "DocsFrApiTryIdHud", schema: { value: Types.f32 } });
const HudPrefab = definePrefab([{ def: Marker, defaults: { value: 0 } }]);

export const HudActor = defineActor(HudPrefab, () => {
  // Un seul HUD existe — une clé statique est plus claire
  const key = "hud";
  return { key };
});
```

**Exemple — instances multiples (clé unique par acteur) :**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";

const Marker = defineComponent({ name: "DocsFrApiTryIdSlot", schema: { value: Types.f32 } });
const EnemyPrefab = definePrefab([{ def: Marker, defaults: { value: 0 } }]);

export const EnemyActor = defineActor(EnemyPrefab, () => {
  const key = String(useEntityId()); // clé unique par ennemi
  return { key };
});
```

**Exemple — dans un composable :**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";

const Marker = defineComponent({ name: "DocsFrApiTryIdKey", schema: { value: Types.f32 } });
const EnemyPrefab = definePrefab([{ def: Marker, defaults: { value: 0 } }]);

export function useKey(): string {
  return String(useEntityId());
}

export const EnemyActor = defineActor(EnemyPrefab, () => ({ key: useKey() }));
```

---

### useTransform()

**Signature:**
```ts check
import { useTransform, type TransformHandle } from "@gwenjs/core/actor";

const check: () => TransformHandle = useTransform;
```

**Description.** Retourne le composant de transformation de l'entité courante. Elle garde un nœud 2D existant : la pose et le parent restent tels quels. Un second appel dans une même factory et un hot swap lisent le nœud tel quel ; une entité neuve stocke `0,0`.

**Retourne:** `TransformHandle` — `translate`, `setPosition`, `rotateTo`, `rotate`, `scaleTo`, et les lectures `world` et `worldRaw`.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, onStart, useTransform } from "@gwenjs/core/actor";

const Tag = defineComponent({ name: "DocsFrApiMoverTag", schema: { value: Types.f32 } });
const MoverPrefab = definePrefab([{ def: Tag, defaults: { value: 0 } }]);

export const MoverActor = defineActor(MoverPrefab, () => {
  const transform = useTransform();
  onStart(() => {
    transform.translate(10, 0);
  });
  return {};
});
```

### useTransform3D()

**Signature :**
```ts check
import { useTransform3D, type Transform3DHandle } from "@gwenjs/core/actor";

const check: () => Transform3DHandle = useTransform3D;
```

**Description.** Pose 3D locale de l'acteur en cours de création. Appelez-la de façon synchrone dans `defineActor()`. Un nœud 3D déjà présent est conservé, donc la racine d'un corps physique survit. `setPosition`, `setRotation` et `setScale` écrivent la pose locale. `teleport` fixe la position et marque l'échantillon d'historique suivant, donc le rendu qui suit saute. Pendant `engine:render`, quand `physicsHz > 0` et que le slot a un nœud, `world` est la pose interpolée. Sinon c'est la pose monde brute, ou l'identité s'il n'y a pas de nœud. Un seul objet est partagé par chaque handle `useTransform3D()` du moteur. La prochaine lecture de `world` de n'importe quel acteur l'écrase. Copiez les champs que vous gardez. Hors d'un acteur, l'appel lève `CORE:OUTSIDE_ACTOR_CONTEXT`.

**Retourne :** `Transform3DHandle`.

**Exemple :**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useTransform3D } from "@gwenjs/core/actor";

const Tag = defineComponent({ name: "DocsFrApiBoxTag", schema: { value: Types.f32 } });
const BoxPrefab = definePrefab([{ def: Tag, defaults: { value: 0 } }]);

export const BoxActor = defineActor(BoxPrefab, () => {
  const transform = useTransform3D();
  transform.setPosition(1, 2, 3);
  return {};
});
```

## Scènes

**Exports :** `defineScene`, `useSystem`, `onEnter`, `onExit`, `onPreload`, `onTransitionEnter`, `onTransitionExit`, `useScenes`, `useOwnerScene`, `deny`, `redirect`

```ts check
import { defineScene, useSystem, onEnter, onExit, onPreload } from '@gwenjs/core/scene'
import { onTransitionEnter, onTransitionExit } from '@gwenjs/core/scene'
import { useScenes, useOwnerScene, deny, redirect } from '@gwenjs/core/scene'
```

`onTransitionExit(cb)` s'exécute sur `scene:transition:leave` et `onTransitionEnter(cb)` sur `scene:transition:enter`. Chaque callback reçoit `{ from, to }`, est attendu, et doit être appelé dans la factory d'un `defineScene()` ; `GwenContextError` sinon.

### defineScene(name, factory, options?)

**Signature:**
```ts check
import {
  defineScene,
  type SceneFactory,
  type SceneOptions,
  type SceneOptionsRefusal,
  type SceneSelf,
} from "@gwenjs/core/scene";
import type { GwenSceneName } from "@gwenjs/schema";

const check: <const N extends GwenSceneName, const Options extends SceneOptions = SceneOptions>(
  name: N,
  factory: (self: SceneSelf<N>) => void,
  options?: Options & SceneOptionsRefusal<Options>,
) => SceneFactory<N> = defineScene;
```

**Description.** Définit une scène de jeu. `defineScene` n'exécute pas la factory : elle renvoie un objet simple. Le runtime de scènes exécute la factory à chaque entrée de la scène, dans un contexte engine actif, donc tous les composables engine sont disponibles. Déclarez les systèmes et les hooks de cycle de vie via des composables. `onExit` s'exécute à chaque sortie et à `engine.stop()`.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| name | `GwenSceneName` | Nom unique de la scène |
| factory | `(self: SceneSelf<N>) => void` | Fonction de setup — appelez `useSystem`, `onEnter`, `onExit` ici. `self.params` sont les paramètres de cette entrée, l'objet que `onEnter` reçoit. `self.onEnter` type `params` depuis `GwenSceneParams` |
| options | `SceneOptions` | Optionnel. Voir [SceneOptions](#sceneoptions) |

**Retourne:** `SceneFactory<N>` — un objet simple `{ sceneName, factory, options }`, qui n'est pas une fonction. `sceneName` conserve le littéral. `options` est absent quand aucune n'est donnée.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, onExit, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsApiScenePosition",
  schema: { x: Types.f32, y: Types.f32 },
});
const PlayerPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);
const PlayerActor = defineActor(PlayerPrefab, (props: { x: number; y: number }) => ({
  start: props,
}));
const MovementSystem = defineSystem("MovementSystem", () => {
  onUpdate(() => {});
});
const RenderSystem = defineSystem("RenderSystem", () => {
  onUpdate(() => {});
});

export const GameScene = defineScene("game", () => {
  useSystem(MovementSystem());
  useSystem(RenderSystem());

  const player = useActor(PlayerActor);
  onEnter(() => {
    player.spawnOnce({ x: 400, y: 530 });
  });
  onExit(() => player.despawnAll());
});
```

### useSystem(plugin)

**Signature:**
```ts check
import { type GwenPlugin } from "@gwenjs/core";
import { useSystem, type SystemHandle } from "@gwenjs/core/scene";
import { type DiscoverablePlugin } from "@gwenjs/core/system";

type Signature = {
  useSystem(plugin: GwenPlugin & Partial<DiscoverablePlugin>): SystemHandle;
};

export const check: Signature = { useSystem };
```

**Description.** Déclare un système actif pendant cette scène. Appelez-la une fois par système, avec le plugin que retourne une factory `defineSystem()` (`MovementSystem()`). Doit être appelé dans la factory d'un `defineScene()`.

**Paramètres:**
| Param | Type | Description |
|---|---|---|
| plugin | `GwenPlugin & Partial<DiscoverablePlugin>` | Le plugin d'un système, par exemple `MovementSystem()` |

**Retourne:** `SystemHandle` — avec `pause()`, `resume()` et `destroy()`.

**Lève:** `GwenContextError` si appelé hors d'une factory `defineScene()`.

**Exemple:**
```ts check
import { defineScene, onExit, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";

const MovementSystem = defineSystem("MovementSystem", () => {
  onUpdate(() => {});
});
const RenderSystem = defineSystem("RenderSystem", () => {
  onUpdate(() => {});
});

export const GameScene = defineScene("game", () => {
  useSystem(MovementSystem());
  const render = useSystem(RenderSystem());
  onExit(() => render.pause());
});
```

### onEnter(cb)

**Signature:**
```ts check
import { onEnter } from "@gwenjs/core/scene";
import type { SceneEnterInfo } from "@gwenjs/schema";

const check: (
  cb: (params: Record<string, unknown> | undefined, info: SceneEnterInfo) => void | Promise<void>,
) => void = onEnter;
```

**Description.** Enregistre un callback déclenché quand la scène est entrée. Reçoit les `params` du déplacement et un objet `info` avec `from` (la scène quittée, ou `null` au démarrage) et `fresh` (`false` quand une scène conservée est entrée à nouveau). Doit être appelé dans la factory d'un `defineScene()`.

**Lève:** `GwenContextError` si appelé hors d'une factory `defineScene()`.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";

const Position = defineComponent({
  name: "DocsApiEnterPosition",
  schema: { x: Types.f32, y: Types.f32 },
});
const PlayerPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);
const PlayerActor = defineActor(PlayerPrefab, (props: { x: number; y: number }) => ({
  start: props,
}));

export const GameScene = defineScene("game", () => {
  const player = useActor(PlayerActor);
  onEnter((params) => {
    const startX = typeof params?.startX === "number" ? params.startX : 400;
    player.spawnOnce({ x: startX, y: 530 });
  });
});
```

### onExit(cb)

**Signature:**
```ts check
import { onExit } from "@gwenjs/core/scene";
import type { SceneExitInfo } from "@gwenjs/schema";

const check: (cb: (info: SceneExitInfo) => void | Promise<void>) => void = onExit;
```

**Description.** Enregistre un callback déclenché quand la scène est quittée. Reçoit `{ to, kept }` : `to` est la scène entrée ensuite, ou `null`, et `kept` vaut `true` quand l'instance est conservée (`keepAlive`) et entrée à nouveau par `back()`. Un nettoyage qui lève une erreur quand la scène est quittée est signalé sur le bus d'erreurs, et le mouvement continue. Doit être appelé dans la factory d'un `defineScene()`.

**Lève:** `GwenContextError` si appelé hors d'une factory `defineScene()`.

**Exemple:**
```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onExit } from "@gwenjs/core/scene";

const Position = defineComponent({
  name: "DocsApiExitPosition",
  schema: { x: Types.f32, y: Types.f32 },
});
const PlayerPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);
const PlayerActor = defineActor(PlayerPrefab, (props: { x: number; y: number }) => ({
  start: props,
}));

export const GameScene = defineScene("game", () => {
  const player = useActor(PlayerActor);
  onExit(() => player.despawnAll());
});
```

### onPreload(cb)

**Signature:**
```ts check
import { onPreload } from "@gwenjs/core/scene";
import type { ScenePreloadEvent } from "@gwenjs/schema";

const check: (cb: (event: ScenePreloadEvent) => void | Promise<void>) => void = onPreload;
```

**Description.** Enregistre un callback déclenché sur `scene:preload` pendant que cette scène est la cible. Les appels s'accumulent dans l'ordre. Doit être appelé dans la factory d'un `defineScene()`.

`event.kind` est ce que sera la scène dans `scene:stack` une fois entrée. Les écouteurs, l'option `preload` et `onPreload()` lisent la même valeur.

| `kind` | Quand |
|---|---|
| `'modal'` | `push` d'une scène avec `overlay: 'modal'`, aussi au-dessus d'une superposition ouverte |
| `'passthrough'` | `push` d'une scène avec `overlay: 'passthrough'`, aussi au-dessus d'une superposition ouverte |
| `'scene'` | Tout autre chargement : première scène, `replace`, `back`, `push` d'une scène sans `overlay`, tout chargement d'un build avec `sceneNavigation` désactivé |

**Lève:** `GwenContextError` avec le code `CORE:OUTSIDE_SCENE_CONTEXT` si appelé hors d'une factory `defineScene()`.

**Exemple:**
```ts check
import { defineScene, onPreload } from "@gwenjs/core/scene";

export const GameScene = defineScene("game", () => {
  onPreload(async (event) => {
    event.progress("level", 1, 1);
  });
});
```

### SceneOptions

**Signature:**
```ts check
import type { SceneOptions } from "@gwenjs/core/scene";
import type { SceneGuard, ScenePreloadEvent } from "@gwenjs/schema";

type Shape = {
  readonly keepAlive?: boolean;
  readonly overlay?: "modal" | "passthrough";
  readonly clock?: "sim" | "real";
  readonly preload?: (event: ScenePreloadEvent) => void | Promise<void>;
  readonly canEnter?: SceneGuard;
};

export const toShape = (options: SceneOptions): Shape => options;
export const fromShape = (shape: Shape): SceneOptions => shape;
```

**Description.** Les options d'une scène : le troisième argument de `defineScene`. Le cœur lit ces cinq clés. Un plugin ajoute les siennes par fusion de déclarations sur `GwenSceneOptions` de `@gwenjs/schema`.

| Clé | Type | Description |
|---|---|---|
| keepAlive | `boolean` | L'instance s'endort au `push` et se réveille au `back()`. Pas avec `overlay` |
| overlay | `'modal' \| 'passthrough'` | Ouvre la scène au-dessus de la courante au lieu de la remplacer. `modal` fige la simulation. `passthrough` laisse le jeu tourner |
| clock | `'sim' \| 'real'` | L'horloge des phases de mise à jour de la scène. Un overlay `modal` prend `real` par défaut |
| preload | `(event: ScenePreloadEvent) => void \| Promise<void>` | S'exécute avant l'entrée dans la scène. `event.kind` est décrit sous [onPreload](#onpreload-cb) |
| canEnter | `SceneGuard` | Garde exécutée avant l'entrée dans la scène par `push`, `replace` ou `back`. Retournez `deny()` ou `redirect()` pour refuser ou détourner |

**Lève:** `GwenError` avec le code `CORE:SCENE_KEEPALIVE_OVERLAY` en dev quand `keepAlive` et `overlay` sont tous deux posés. `CORE:FEATURE_DISABLED` quand le build désactive la fonctionnalité correspondante.

**Exemple:**
```ts check
import { defineScene } from "@gwenjs/core/scene";

export const PauseScene = defineScene(
  "pause",
  () => {
    // ...
  },
  { overlay: "modal" },
);
```

### useScenes()

**Signature:**
```ts check
import { useScenes } from "@gwenjs/core/scene";
import type { GwenSceneNavigator } from "@gwenjs/schema";

const check: () => GwenSceneNavigator = useScenes;
```

**Description.** Retourne le navigateur de scènes du moteur courant. Ses méthodes sont `replace(name, params?)`, `push(name, params?)`, `back()` et `close(name)`. Chacune retourne une `Promise<NavigationResult>`. Ses champs sont `current`, `stack`, `history`, `entries` et `kept`. Voir [Navigation entre scènes](/fr/essentials/scene-navigation).

**Retourne:** `GwenSceneNavigator`.

**Lève:** `GwenError` avec le code `CORE:FEATURE_DISABLED` quand le build désactive la fonctionnalité `sceneNavigation`. `GwenContextError` avec le code `CORE:OUTSIDE_ENGINE_CONTEXT` hors d'un contexte engine.

**Exemple:**
```ts check
import { defineScene, useScenes } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";

let gameOver = false;

export const GameScene = defineScene("game", () => {
  const scenes = useScenes();
  onUpdate(() => {
    if (gameOver) scenes.replace("menu");
  });
});
```

### useOwnerScene()

**Signature:**
```ts check
import { useOwnerScene } from "@gwenjs/core/scene";
import type { GwenSceneName } from "@gwenjs/schema";

const check: () => GwenSceneName | null = useOwnerScene;
```

**Description.** Retourne le nom de la scène qui possède le code en cours d'exécution, ou `null` hors de toute scène. Elle lit la portée courante : la factory de la scène, un système ou un acteur de la scène, ou un hook de frame de la scène. Elle ne lève dans aucun contexte.

**Retourne:** `GwenSceneName | null`.

### deny(message?)

**Signature:**
```ts check
import { deny } from "@gwenjs/core/scene";
import type { SceneGuardVerdict } from "@gwenjs/schema";

const check: (message?: string) => SceneGuardVerdict = deny;
```

**Description.** Le verdict de `canEnter` qui refuse la scène. La navigation se résout en `{ ok: false, reason: 'denied' }`, avec `message` quand il est donné.

**Exemple:**
```ts check
import { defineScene, deny } from "@gwenjs/core/scene";

const keyOwned = false;

defineScene("boss", () => {}, {
  canEnter: () => (keyOwned ? true : deny("The door is locked.")),
});
```

### redirect(scene, params?)

**Signature:**
```ts check
import { redirect } from "@gwenjs/core/scene";
import type { GwenSceneName, SceneGuardVerdict } from "@gwenjs/schema";

const check: (scene: GwenSceneName, params?: Record<string, unknown>) => SceneGuardVerdict =
  redirect;
```

**Description.** Le verdict de `canEnter` qui entre dans `scene` avec `params` à la place, comme la requête le demandait. La garde de `scene` s'exécute d'abord. Une chaîne de plus de 8 redirections dans une navigation est rejetée avec `CORE:SCENE_GUARD_LOOP`.

**Exemple:**
```ts check
import { defineScene, redirect } from "@gwenjs/core/scene";

const loggedIn = false;

defineScene("shop", () => {}, {
  canEnter: () => (loggedIn ? true : redirect("login")),
});
```

## Utilitaires

**Utilisation :**
```ts check
import { useTween, useSequence } from "@gwenjs/core/tween";
```

### useTween(options)

Import : `import { useTween, useSequence } from '@gwenjs/core/tween'`. Les deux composables demandent un contexte moteur actif.

**Signature:**
```ts check
import {
  useTween,
  type TweenHandle,
  type TweenOptions,
  type TweenableValue,
} from "@gwenjs/core/tween";

const check: <T extends TweenableValue>(options: TweenOptions<T>) => TweenHandle<T> | null =
  useTween;
```

**Description.** Crée une animation tween. Retourne un gestionnaire avec les méthodes pour lancer, mettre en pause, reprendre, remettre à zéro et enregistrer un callback de fin. Retourne `null` si la politique du pool est `drop` et que le pool est épuisé. La politique par défaut agrandit le pool.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| options.duration | `number` | Durée en secondes |
| options.easing | `EasingName \| ((t: number) => number)` | Nom ou fonction d'atténuation (optionnel) |
| options.loop | `boolean` | Boucler l'animation (optionnel) |
| options.yoyo | `boolean` | Inverser l'animation à chaque boucle (optionnel) |

**Retourne:** `TweenHandle<T> | null` — contrôleur tween avec les méthodes `.play({ from, to })`, `.pause()`, `.resume()`, `.reset()`, `.onComplete(cb)` et les propriétés `.value`, `.playing`, ou `null` si un pool `drop` est épuisé.

**Exemple:**
```ts check
import { useTween } from "@gwenjs/core/tween";

export function fadeIn(): void {
  const opacity = useTween<number>({ duration: 0.5, easing: "easeInOutQuad" });
  if (opacity === null) return;
  opacity.play({ from: 0, to: 1 });
  opacity.onComplete(() => {
    console.log(opacity.value);
  });
}
```

### useSequence(steps)

**Signature:**
```ts check
import { useSequence } from "@gwenjs/core/tween";

type Steps = Parameters<typeof useSequence>[0];
type Handle = ReturnType<typeof useSequence>;

const check: (steps: Steps, options?: { readonly repeat?: boolean }) => Handle = useSequence;
```

**Description.** Exécute des tweens, des attentes chronométrées et des fonctions dans l'ordre. Une étape est `{ tween, from, to }`, `{ wait }` (secondes) ou une fonction, appelée sans argument. Avec `{ repeat: true }`, la première étape suit la dernière, et `onComplete` s'exécute à la fin de chaque cycle. Le temps passé après la fin d'une attente compte pour l'attente suivante ; une attente après une étape tween compte à partir de la mise à jour qui termine le tween. Appeler `play()` à nouveau relance la séquence depuis la première étape. Doit être appelé dans un contexte moteur ; lève `GwenContextError` sinon.

**Retourne:** `SequenceHandle` — `.play()`, `.pause()`, `.reset()`, `.onComplete(cb)`.

**Exemple:**
```ts check
import { useSequence, useTween } from "@gwenjs/core/tween";

export function intro(): void {
  const fadeIn = useTween<number>({ duration: 0.5 });
  const fadeOut = useTween<number>({ duration: 0.5 });
  if (fadeIn === null || fadeOut === null) return;
  const seq = useSequence([
    { tween: fadeIn, from: 0, to: 1 },
    { wait: 0.5 },
    { tween: fadeOut, from: 1, to: 0 },
  ]);
  seq.play();
}
```

## `@gwenjs/core/store`

`defineStore(name, init, { scope })` nomme un état : `scope` vaut `"game"` (par défaut) ou `"scene"`. `useStore(store)` rend son objet simple, `store.reset()` lui donne les valeurs d'un nouvel `init()`. Les deux lèvent un `GwenContextError` hors de leur portée. Voir [État partagé](/fr/essentials/shared-state).

## `@gwenjs/core/node`

Point d'entrée réservé à Node. L'importer déclare que le code tourne dans Node. Rien n'est deviné à l'exécution. Le glue et le binaire sont cherchés dans le dossier `wasm/` du paquet.

**Exports :** `loadGwenModule`, `createEngine`, `setupGwen`. Types : `CoreVariant`, `InitWasmOptions`.

**Utilisation :**
```ts check
import { createEngine, loadGwenModule, setupGwen } from '@gwenjs/core/node'
```

### loadGwenModule(variant)

**Signature :**
```ts check
import { loadGwenModule, type CoreVariant } from "@gwenjs/core/node";

const check: (variant: CoreVariant) => Promise<WebAssembly.Module> = loadGwenModule;
```

**Description.** Compile `gwen_core_bg.wasm` pour `variant`, une seule fois par processus. Chaque appel pour la même variante renvoie la même promesse, donc le même `WebAssembly.Module`.

**Lève :** rejette avec une `GwenError` `CORE:WASM_LOAD_ERROR` quand l'artefact manque. Le message nomme `gwen_core_bg.wasm` et les trois chemins essayés. Un rejet n'est pas mis en cache : l'appel suivant cherche de nouveau et rejette avec une nouvelle erreur.

### createEngine(options?)

**Signature :**
```ts check
import type { GwenEngine, GwenEngineOptions } from "@gwenjs/core";
import { createEngine, type InitWasmOptions } from "@gwenjs/core/node";

const check: (options?: GwenEngineOptions & InitWasmOptions) => Promise<GwenEngine> = createEngine;
```

**Description.** Valide la config, puis appelle [`setupGwen`](#node-setupgwen). Avec `_bridge`, elle passe les options à `createEngine` de `@gwenjs/core`. Une config invalide rejette avec `GwenConfigError` avant tout chargement WASM.

### setupGwen(options?) {#node-setupgwen}

**Signature :**
```ts check
import type { GwenEngine, GwenEngineOptions } from "@gwenjs/core";
import { setupGwen, type InitWasmOptions } from "@gwenjs/core/node";

const check: (options?: GwenEngineOptions & InitWasmOptions) => Promise<GwenEngine> = setupGwen;
```

**Description.** Charge le WASM et crée le moteur. Aucune option n'est requise : la variante est `light`.

- **Isolé.** `wasmInstance` vaut `"isolated"` par défaut : chaque moteur a sa propre instance et sa propre mémoire linéaire.
- **Module en cache.** Le binaire vient de `loadGwenModule(variant)`, compilé une fois par variante.
- **Vos sources l'emportent.** Le côté glue est `glue` ou `jsUrl`. Le côté binaire est `wasmUrl`, `wasmBytes` ou `wasmModule`. Une valeur par défaut n'est injectée que pour le côté que vous avez laissé vide : passer un seul côté ne provoque jamais d'erreur de double source.

**Exemple :**
```ts check
import { createEngine } from "@gwenjs/core/node";

export async function run(): Promise<void> {
  const engine = await createEngine({ variant: "physics2d" });
  await engine.startExternal();
  await engine.advance(1 / 60);
  await engine.stop();
}
```

Bun et Deno avec la compatibilité Node ne sont pas testés.

## GwenCoreAbiError

`GwenCoreAbiError` est l'erreur publique quand l'`abi` d'un binaire du noyau est absent ou n'est pas le nombre attendu par ce paquet (`CORE:WASM_ABI_MISMATCH`). `expected` est ce nombre. `actual` est le nombre, ou `null`. `init` la lève avant toute instance (#712).

## GwenWasmMismatchError

`GwenWasmMismatchError` est l'erreur publique d'un écart entre la glue et le binaire (`CORE:WASM_GLUE_MISMATCH`). `reason` vaut `build`, `fingerprint`, `exports` ou `imports`. `expected` et `actual` nomment les deux côtés. `checkGwenModule` (internal, non exporté depuis `@gwenjs/core` ; `packages/core/src/engine/wasm-contract.ts:3`) la lève sur le module compilé, avant toute instance. `init` appelle ce contrôle avant d'acquérir une instance (#263).

En développement, l'indice est `Load the binary with the factory of the same build (pnpm build:wasm rebuilds both).` Une build de production omet l'indice.

## Migration

Un plugin qui importe `@gwenjs/core` déplace ses imports vers `@gwenjs/schema` et les entrées `#gwen/<x>` : voir [Sortir un plugin du core](/fr/kit/leaving-core).

Noms retirés du bridge WASM de core. La physique est une surface qu'un plugin déclare et lit avec `useWasmSurface` de `@gwenjs/core/bridge`. `WasmEngine` est désormais l'ensemble des exports de base de chaque variante.

| Genre | Ancien | Nouveau |
| --- | --- | --- |
| membre | `hasPhysics` (`WasmBridge`) | `useWasmSurface(...).variant` |
| membre | `getPhysicsBridge` (`WasmBridge`) | `useWasmSurface(...).exports`, ou `.requireExports()` pour vérifier d'abord les noms déclarés |
| type | `WasmEnginePhysics2D` (`@gwenjs/core/internal`) | `Physics2DWasmBridge` (`@gwenjs/physics2d`) |
| type | `WasmEnginePhysics3D` (`@gwenjs/core/internal`) | `Physics3DWasmBridge`, défini dans `@gwenjs/physics3d` |
| type | `WasmEngine` avec les membres physique optionnels | `WasmEngine` ne tient que les exports de base |
| fonction | `detectCoreVariant` (`@gwenjs/core/internal`) | Déclarer `meta.coreBuild` sur le module. L'app résout le build (`CoreBuildResolution`). `CoreVariant` est désormais le type de nom de build du schéma, il accepte donc tout nom déclaré |
| entrée | `@gwenjs/core/internal` | Supprimée. `WasmBridgeImpl`, `executeAsync`, `runScenePreload`, `TweenPlugin`, `TweenPluginOptions` -> `@gwenjs/core/bootstrap`. `hotCompareComponent`, `hotReplaceActor`, `hotReplaceLayout`, `hotReplacePlugin`, `hotReplaceScene`, `hotReplaceSystem`, `GwenHotKind`, `GwenHotReloadReason`, `GwenHotReport` -> `@gwenjs/core/hmr`. `asFullEngine`, `reportRejectedHook`, `GwenCoreGlueFactoryModule` -> `@gwenjs/core`. Tout autre nom n'a pas de point d'entrée public |
