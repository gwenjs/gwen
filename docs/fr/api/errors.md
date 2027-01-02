---
title: Erreurs
---

# Erreurs

Un `GwenError` rend `[where] what`, puis `Fix: <hint>` quand `hint` est défini, puis `See <docsUrl> (<code>)`. Deux arguments utilisent `GWEN` comme `where`. `docsUrl` vaut `docsBase + "/api/errors#" + ancre`. `docsBase` est le champ statique `docsBase` de la classe, ou `https://gwenjs.github.io/gwen`. L'ancre met le code en minuscules et remplace `:` et `_` par `-`.

Hors d'un contexte actif, capturez le handle avant un `await` :

```ts check
import { onStart, useTransform } from '@gwenjs/core/actor'

declare function loadAssets(): Promise<void>

// ✅ Capture handle synchronously in factory, use as closure after await
const transform = useTransform();
onStart(async () => {
  await loadAssets();
  transform.setPosition(400, 300); // closure — context not needed
});
```

## Espaces de noms

| Prefix           | Owner package (repo)                             | Codes const               | docsBase                                  |
| ---------------- | ------------------------------------------------ | ------------------------- | ----------------------------------------- |
| `CORE`           | `@gwenjs/core` (gwen)                            | `CoreErrorCodes`          | `https://gwenjs.github.io/gwen`           |
| `KIT`            | `@gwenjs/kit` (gwen)                             | `KitErrorCodes`           | `https://gwenjs.github.io/gwen`           |
| `SCHEMA`         | `@gwenjs/schema` (gwen)                          | —                         | `https://gwenjs.github.io/gwen`           |
| `APP`            | `@gwenjs/app` (gwen)                             | `AppErrorCodes`           | `https://gwenjs.github.io/gwen`           |
| `VITE`           | `@gwenjs/vite` (gwen)                            | `ViteErrorCodes`          | `https://gwenjs.github.io/gwen`           |
| `MATH`           | `@gwenjs/math` (gwen)                            | `MathErrorCodes`          | `https://gwenjs.github.io/gwen`           |
| `PHYSICS`        | `@gwenjs/physics-core` (gwen)                    | `PhysicsErrorCodes`       | `https://gwenjs.github.io/gwen`           |
| `PHYSICS2D`      | `@gwenjs/physics2d` (gwen)                       | `Physics2DErrorCodes`     | `https://gwenjs.github.io/gwen`           |
| `PHYSICS3D`      | `@gwenjs/physics3d` (gwen)                       | `Physics3DErrorCodes`     | `https://gwenjs.github.io/gwen`           |
| `RENDERER`       | `@gwenjs/renderer-core` (gwen)                   | `RendererErrorCodes`      | `https://gwenjs.github.io/gwen`           |
| `CAMERA`         | `@gwenjs/camera-core` (gwen)                     | `CameraErrorCodes`        | `https://gwenjs.github.io/gwen`           |
| `CONFORMANCE`    | `@gwenjs/plugin-conformance` (gwen)              | `ConformanceErrorCodes`   | `https://gwenjs.github.io/gwen`           |
| `AUDIO`          | `@gwenjs/audio` (gwenjs/audio)                   | `AudioErrorCodes`         | `https://gwenjs.github.io/audio`          |
| `ASSETS`         | `@gwenjs/assets` (gwenjs/assets)                 | `AssetsErrorCodes`        | `https://gwenjs.github.io/assets`         |
| `RENDERER_THREE` | `@gwenjs/renderer-three` (gwenjs/renderer-three) | `RendererThreeErrorCodes` | `https://gwenjs.github.io/renderer-three` |
| `INSPECTOR`      | `@gwenjs/inspector` (gwenjs/inspector)           | `InspectorErrorCodes`     | `https://gwenjs.github.io/inspector`      |
| `INPUT`          | `@gwenjs/input` (gwenjs/input)                   | —                         | `https://gwenjs.github.io/input`          |
| `RENDERER_HTML`  | `@gwenjs/renderer-html` (gwenjs/renderer-html)   | —                         | `https://gwenjs.github.io/renderer-html`  |
| `SPRITE`         | `@gwenjs/sprite` (gwenjs/sprite)                 | `SpriteErrorCodes`        | `https://gwenjs.github.io/sprite`         |
| `PLATFORMER`     | `@gwenjs/platformer-2d` (gwenjs/platformer-2d)   | —                         | `https://gwenjs.github.io/platformer-2d`  |

`RENDERER_THREE` lève `NOT_MOUNTED` et `OBJECT_ALREADY_ATTACHED`, et signale `WEBGL_UNAVAILABLE` sur `engine.errors`. `INSPECTOR` n'a aucun code sur cette page. Les codes `AUDIO:` sont documentés sur le site du plugin, [gwenjs.github.io/audio/api/errors](https://gwenjs.github.io/audio/api/errors), pas ici. Les codes `ASSETS:` sont documentés sur le site du plugin, [gwenjs.github.io/assets/api/errors](https://gwenjs.github.io/assets/api/errors), pas ici. Les codes `RENDERER_THREE:` sont documentés sur le site du plugin, [gwenjs.github.io/renderer-three/api/errors](https://gwenjs.github.io/renderer-three/api/errors), pas ici.

## @gwenjs/core

<!-- errors-table:start CORE | node scripts/errors-table.mjs --write -->
### CORE:HOOK_NAME_INVALID {#core-hook-name-invalid}

Cause. Le nom n'est pas `namespace:action` (`reason` `"format"`), ou `emit` / un `engine.hooks.callHook*` de plugin a utilisé un espace de noms réservé (`reason` `"reserved"`) : `engine`, `entity`, `scene`, `plugin`, `actor`, `prefab`, `service`. Fix. Utilisez `"namespace:action"`, par exemple `"enemy:died"`. Écoutez un nom réservé avec `useHook`. Émettez un nom de votre espace de noms, déclaré avec `defineHooks`.

### CORE:INTROSPECTION_PAGE_INVALID {#core-introspection-page-invalid}

Cause. `introspection.entities(page)` a reçu une requête hors de ses bornes : `page` n'est pas un objet, `offset` n'est pas un entier sûr de 0 ou plus, ou `limit` n'est pas un entier sûr de 1 à `limits.maxPageSize` (1000 par défaut). Le message nomme le champ, la valeur reçue et le plafond de page. La requête n'est jamais ramenée dans l'intervalle. Fix. Passez `{ offset, limit }` avec un `limit` de 1 à `introspection.limits.maxPageSize`. Relevez le plafond avec l'option moteur `introspection.maxPageSize` (de 1 à 2000000).

### CORE:COMPONENT_LOOKUP_STALE {#core-component-lookup-stale}

Cause. Builds dev seulement. `lookup.columns` d'un `useComponentLookup` a été lu après un changement du stockage des entités depuis le dernier `locate` qui a trouvé une ligne : un composant a été gagné ou perdu (cela inclut une création avec composants et la destruction d'une entité qui en a), ou une entité a été endormie ou réveillée. Un composant de n'importe quel type compte, pas seulement celui que vous cherchez. Le curseur pointe encore sur des vues prises avant ce changement. Tant qu'une boucle de chunk est ouverte, un changement mis en file ne compte pas ; une fois la boucle fermée, il est appliqué, et `columns` est périmé jusqu'au prochain `locate`. Une croissance de la mémoire wasm sans tel changement n'est pas détectée : rappelez `locate` après tout ce qui peut faire grandir la mémoire. Fix. Rappelez `lookup.locate(index, generation)`, puis relisez `lookup.columns`. Les builds prod ne vérifient pas.

### CORE:WASM_EXPORT_MISSING {#core-wasm-export-missing}

Cause. `requireExports()` a trouvé un nom déclaré par la surface que la glue active n'exporte pas comme fonction. Le message liste ces noms, par exemple `Missing WASM exports: physics3d_init, physics3d_step.` Obtenir le handle ne lève pas. Fix. Ne déclarez que des exports de la variante active, ou chargez la variante qui les fournit.

### CORE:ALLOC_OPS_INVALID {#core-alloc-ops-invalid}

Cause. `measureAllocations(run, opts)` a reçu un `opts.ops` qui n'est pas un entier strictement positif. Le message est `measureAllocations: ops must be a positive integer.` Rien n'est mesuré. Fix. Passez `opts.ops` comme entier supérieur ou égal à 1.

### CORE:ALLOC_WARMUP_INVALID {#core-alloc-warmup-invalid}

Cause. `measureAllocations(run, opts)` a reçu un `opts.warmup` qui n'est pas un entier supérieur ou égal à 0. Le message est `measureAllocations: warmup must be a non-negative integer.` Rien n'est mesuré. Fix. Passez `opts.warmup` comme entier supérieur ou égal à 0.

### CORE:ALLOC_GC_MISSING {#core-alloc-gc-missing}

Cause. `measureAllocations` a tourné sans `globalThis.gc` : Node n'a pas été lancé avec `--expose-gc`. Le message est `measureAllocations: run via pnpm test:alloc, --expose-gc is missing.` Rien n'est mesuré. Fix. Lancez le code via `pnpm test:alloc`, ou démarrez Node avec `--expose-gc`.

### CORE:FRAME_LOOP_SLOTS_MISMATCH {#core-frame-loop-slots-mismatch}

Cause. `measureFrameLoop` a créé la scène de référence et `bulkSpawnWithTransforms` a retourné un nombre de slots différent du nombre d'entités. Le message est `bulkSpawnWithTransforms returned <slots> slots, expected <n>.` Rien n'est mesuré. Fix. Reconstruisez le wasm gwen-core de cette variante, puis relancez le bench.

### CORE:FRAME_LOOP_HANDLERS_MISMATCH {#core-frame-loop-handlers-mismatch}

Cause. `measureFrameLoop` a avancé les frames et le système de référence a exécuté son handler `onUpdate` ou `onRender` un nombre de fois différent du nombre de frames avancées. Le message est `frame handlers ran update=<u> render=<r>, expected <e>.` La cause habituelle est un `install` qui enveloppe ou remplace `handle.advance`, si bien qu'une frame tourne deux fois. Rien n'est mesuré. Fix. N'enveloppez pas et ne remplacez pas `handle.advance` dans `install` : le système de référence doit tourner une fois par frame.

### CORE:ACTOR_SPAWN_PENDING {#core-actor-spawn-pending}

Cause. L'api d'un acteur a été lue dans une boucle de chunks ouverte avant que sa factory ne s'exécute. Un acteur créé dans une boucle de chunks ouverte exécute sa factory et son `onStart` à la fermeture de la boucle la plus externe. D'ici là, ces lecteurs lèvent, et le message nomme l'acteur : l'`api` d'un handle `placeActor` ou `useChildren().add`, une méthode publique appelée via `useActor`, `useActor(Def).getAll()` et `[...useActor(Def)]`, et `useActorQuery`. `useActor(Def).get()` retourne `undefined` à la place. Pendant que la boucle la plus externe exécute les factories différées, `getAll()`, l'itérateur et `useActorQuery` sautent une instance dont la factory n'a pas encore retourné : une factory différée ou un `onStart` ne lève pas là, il ne liste ni sa propre instance ni un frère plus récent. Fix. Lisez l'api après la fermeture de la boucle. `moveTo()` et `despawn()` du handle fonctionnent avant. Un acteur despawné, ou dont la factory différée a levé, ne lève plus : son api vaut `undefined`.

### CORE:ACTOR_POOL_NO_COMPONENT {#core-actor-pool-no-component}

Cause. Builds dev seulement, un avertissement sur le logger `pool:<actorName>`, pas sur `engine.errors`. Un pool a relâché un acteur dont le prefab n'a aucun composant, donc le pool ne peut pas le marquer dormant. L'avertissement est journalisé une fois par pool et par moteur, au premier relâchement de ce type. L'entité relâchée reste vivante et réutilisable, mais les requêtes, les hooks et les lectures de transform la voient encore. Fix. Donnez au prefab au moins un composant. Les builds prod ne vérifient pas.

### CORE:OUTSIDE_ENGINE_CONTEXT {#core-outside-engine-context}

Cause. L'appel est hors de `defineSystem()`, `defineActor()`, `defineScene()`, `plugin setup()` ou `engine.run()`. Fix. Capturez la poignée dans la fabrique, puis utilisez-la comme closure après `await`.

### CORE:OUTSIDE_ACTOR_CONTEXT {#core-outside-actor-context}

Cause. L'appel est hors de `defineActor()`. Fix. Capturez la poignée dans la fabrique, puis utilisez-la comme closure après `await`.

`useEntityId`, `useTransform`, `useTransform3D`, `useChildren`, `useComponent` (forme à un argument), `onStart`, `onDestroy`, `onRelease`, `onReset`, `onEnable` et `onDisable` lancent ce code. Les composables physique aussi : `useDynamicBody`, `useKinematicBody`, `useStaticBody`, `useBoxCollider`, `useSphereCollider`, `useCapsuleCollider`, `useConvexCollider`, `useMeshCollider`, `useHeightfieldCollider` et `useCompoundCollider`.

### CORE:OUTSIDE_SYSTEM_CONTEXT {#core-outside-system-context}

Cause. L'appel est hors de `defineSystem()`, de `defineActor()` ou d'une fabrique `defineScene()`. Fix. Capturez la poignée dans la fabrique, puis utilisez-la comme closure après `await`.

`onBeforeUpdate`, `onUpdate`, `onAfterUpdate` et `onRender` lancent ce code. Ils fonctionnent dans un système, un acteur ou une fabrique `defineScene()`, et lèvent dans `onEnter`, dans le `setup()` d'un plugin et hors de toute portée.

### CORE:OUTSIDE_SCENE_CONTEXT {#core-outside-scene-context}

Cause. L'appel est hors de `defineScene()`. Fix. Capturez la poignée dans la fabrique, puis utilisez-la comme closure après `await`.

Après un `await` dans une fonction d'aide appelée depuis `onEnter`, la fonction d'aide, ou un acteur qu'elle spawne, a perdu la scène : `useStore` d'un store de scène lève ce code. Écrivez l'`await` dans `onEnter`, ou gardez la fonction d'aide : dans la factory, écrivez la fonction async directement dans `withAsyncContext(...)`. Voir [contextes asynchrones](/fr/advanced/async-context).

### CORE:OUTSIDE_LAYOUT_CONTEXT {#core-outside-layout-context}

Cause. L'appel est hors de `defineLayout()`. Fix. Capturez la poignée dans la fabrique, puis utilisez-la comme closure après `await`.

`placeActor`, `placeGroup` et `placePrefab` lancent ce code.

### CORE:HISTORY_BUFFERS_UNAVAILABLE {#core-history-buffers-unavailable}

Cause. `transform_history_commit` ou `transform3d_history_commit` n'a pas pu allouer ses deux buffers d'historique au premier commit. Leur taille croît avec `maxEntities` ; la taille a débordé ou la réservation mémoire a échoué. Le message est `history buffers cannot be allocated`. Rien n'est stocké. À travers une surface WASM, l'erreur est une `GwenWasmError`. Fix. Baissez `maxEntities`, ou libérez de la mémoire avant la première frame.

### CORE:OUTSIDE_CLEANUP_CONTEXT {#core-outside-cleanup-context}

Cause. L'appel est hors de `defineActor()`, `plugin setup()` ou `withCleanup()`. Fix. Capturez la poignée dans la fabrique, puis utilisez-la comme closure après `await`.

### CORE:TRANSFORM_REF_INVALID {#core-transform-ref-invalid}

Cause. Le lecteur `transform:2d` ou `transform:3d` a rejeté un appel. `GwenTransformRefError.reason` nomme le cas : `dead-entity` (`track` d'une entité qui n'est pas vivante), `foreign-engine` (`read` d'une ref suivie sur un autre moteur, ou par l'autre lecteur) ou `engine-stopped` (`track` après l'arrêt du moteur). Fix. Suivez une entité vivante, lisez une ref avec le lecteur du moteur qui l'a suivie, et appelez `track` avant `stop()`.

`read` d'une ref libérée, ou dont l'entité a été détruite, renvoie false et ne lève rien. `release` d'une ref d'un autre moteur ne fait rien.

### CORE:SCHEMA_DESCRIPTOR_UNKNOWN {#core-schema-descriptor-unknown}

Cause. `computeSchemaLayout` a trouvé un champ numérique dont `read` ou `write` n'est pas un accesseur de son type : l'un de `getInt32`, `getUint32`, `getFloat32`, `getFloat64` pour `read`, et son jumeau `setInt32`, `setUint32`, `setFloat32`, `setFloat64` pour `write`. Le message nomme le champ et l'accesseur. L'erreur est levée au calcul du layout, avant toute écriture. Fix. Mettez dans le schéma un descripteur `Types.*` tel quel. Un descripteur construit depuis des données non typées (JSON, fichier) doit copier une entrée de `Types`, pas inventer `read` ou `write`.

- `CORE:ACTOR_PLUGIN_NOT_READY` {#core-actor-plugin-not-ready}
- `CORE:ACTOR_NO_LIVE_INSTANCE` {#core-actor-no-live-instance}
- `CORE:ACTOR_CIRCULAR_OWNERSHIP` {#core-actor-circular-ownership}
- `CORE:INVALID_CHUNK_SIZE` {#core-invalid-chunk-size}
- `CORE:INVALID_ENTITY_ID` {#core-invalid-entity-id}
- `CORE:LAYOUT_DISPOSE_FAILED` {#core-layout-dispose-failed}
- `CORE:LAYOUT_HANDLE_NOT_SPAWNED` {#core-layout-handle-not-spawned}
- `CORE:LAYOUT_LOAD_FAILED` {#core-layout-load-failed}
- `CORE:ACTOR_POOL_EXHAUSTED` {#core-actor-pool-exhausted}
- `CORE:INVALID_COMPONENT_SCHEMA` {#core-invalid-component-schema}
- `CORE:DEFINITION_INCOMPLETE` {#core-definition-incomplete} `defineSystem(name)`, `defineComponent(name)`, `defineActor(name, prefab)` ou `defineActor(prefab)` a été appelé sans sa fonction setup ou sa factory. L'erreur est levée à l'installation du système, ou à l'appel de `defineComponent` et de `defineActor`. Elle est aussi levée quand `defineActor` reçoit ses arguments dans le mauvais ordre, ou une fonction en troisième argument.
- `CORE:INVALID_COMPONENT_TYPE` {#core-invalid-component-type}
- `CORE:SCENE_PRELOAD_FAILED` {#core-scene-preload-failed} — le rejet d'un gestionnaire `scene:preload` lance `GwenScenePreloadError` : `cause` est le premier rejet, la transition est annulée et la progression `1` n'est pas émise.
- `CORE:FRAME_LOOP_ERROR` {#core-frame-loop-error}
- `CORE:PLUGIN_SETUP_ERROR` {#core-plugin-setup-error}
- `CORE:PLUGIN_RUNTIME_ERROR` {#core-plugin-runtime-error}
- `CORE:WASM_LOAD_ERROR` {#core-wasm-load-error} `initWasm` mappe `WebAssembly.LinkError` et `WebAssembly.CompileError` levés par `glue.initSync` vers ce code (`packages/core/src/engine/wasm-instance-provider.ts:69`). `cause` est cette erreur. Le message est le texte de l'erreur, écrit comme une phrase (`packages/core/src/engine/wasm-instance-provider.ts:70`).
- `CORE:WASM_TIMEOUT` {#core-wasm-timeout}
- `CORE:WASM_PANIC` {#core-wasm-panic}
- `CORE:QUERY_CAPACITY_EXCEEDED` {#core-query-capacity-exceeded}
- `CORE:ENTITY_LIMIT_REACHED` {#core-entity-limit-reached}
- `CORE:COMPONENT_TYPE_LIMIT_REACHED` {#core-component-type-limit-reached} — enregistrer un type de composant de plus lance `GwenComponentLimitError`.
- `CORE:COMPONENT_TYPE_IN_USE` {#core-component-type-in-use} — component type {type_id} still has rows
- `CORE:INVALID_PARENT` {#core-invalid-parent}
- `CORE:INVALID_MAX_ENTITIES` {#core-invalid-max-entities}
- `CORE:BUFFER_LENGTH_MISMATCH` {#core-buffer-length-mismatch}
- `CORE:WASM_MODULE_REGION_TOO_SMALL` {#core-wasm-module-region-too-small}
- `CORE:WASM_MODULE_REGION_INVALID` {#core-wasm-module-region-invalid}
- `CORE:INVALID_SHARED_BUFFER` {#core-invalid-shared-buffer}
- `CORE:ENTITY_NOT_ALIVE` {#core-entity-not-alive} — `add_entity_transform` ou `transform3d_add` a reçu un index sans entité vivante. Aucun nœud n'est stocké.
- `CORE:COMPONENT_WRITE_REJECTED` {#core-component-write-rejected}
- `CORE:UNCAUGHT_ERROR` {#core-uncaught-error}
- `CORE:UNHANDLED_REJECTION` {#core-unhandled-rejection}
- `CORE:ERROR_HANDLER_FAILED` {#core-error-handler-failed}
- `CORE:MEMORY_VIEW_INVALID` {#core-memory-view-invalid}
- `CORE:MEMORY_VIEW_DETACHED` {#core-memory-view-detached} Cause. Builds de développement seulement. La mémoire WASM a grandi alors qu'une vue tenait encore un tableau construit sur l'ancien buffer : ce tableau est vide. Fix. Relisez `view.array` à chaque usage et ne gardez pas le tableau. Un plugin qui relit `.array` à chaque usage et ne donne le tableau à personne le déclare avec `rereadsArray: true` dans le descripteur de la vue, posé sous `__GWEN_DEV__` ; omettez le champ si l'une des deux conditions est fausse.
- `CORE:WASM_NOT_INITIALIZED` {#core-wasm-not-initialized}
- `CORE:WASM_VARIANT_MISMATCH` {#core-wasm-variant-mismatch}
- `CORE:SHARED_BUFFER_ALLOC_FAILED` {#core-shared-buffer-alloc-failed}
- `CORE:SHARED_MEMORY_INVALID_SIZE` {#core-shared-memory-invalid-size}
- `CORE:SHARED_MEMORY_EXHAUSTED` {#core-shared-memory-exhausted}
- `CORE:SHARED_MEMORY_SENTINEL_OVERWRITE` {#core-shared-memory-sentinel-overwrite}
- `CORE:WASM_MODULE_ABI_MISMATCH` {#core-wasm-module-abi-mismatch}
- `CORE:ADVANCE_REENTRANT` {#core-advance-reentrant}
- `CORE:INVALID_STATE_TRANSITION` {#core-invalid-state-transition}
- `CORE:WASM_MODULE_NO_MEMORY` {#core-wasm-module-no-memory}
- `CORE:WASM_REGION_NOT_FOUND` {#core-wasm-region-not-found}
- `CORE:WASM_CHANNEL_NOT_FOUND` {#core-wasm-channel-not-found}
- `CORE:WASM_MODULE_NOT_FOUND` {#core-wasm-module-not-found}
- `CORE:COMPONENT_LAYOUT_INVALID` {#core-component-layout-invalid}
- `CORE:ARCHETYPE_LIMIT_REACHED` {#core-archetype-limit-reached}
- `CORE:QUERY_INVALID` {#core-query-invalid}
- `CORE:QUERY_PER_ENTITY_PATH` {#core-query-per-entity-path}
- `CORE:STORAGE_INCONSISTENT` {#core-storage-inconsistent}
- `CORE:INVALID_CONFIG` {#core-invalid-config}
- `CORE:PLUGIN_NOT_FOUND` {#core-plugin-not-found}
- `CORE:PLUGIN_DEPENDENCY_MISSING` {#core-plugin-dependency-missing} `engine.use` rejeté parce qu'un plugin ou un service requis n'est pas installé.
- `CORE:PLUGIN_INVALID_SHAPE` {#core-plugin-invalid-shape} `engine.use` a rejeté un plugin qui déclare une clé de cycle de vie que le moteur n'appelle jamais, un `extensionApi` invalide (`major` entier >= 1, `minor` entier >= 0), ou une entrée `requires.plugins` invalide (nom absent ou non textuel, `extensionApi` invalide, ou le même nom deux fois). `keys` nomme le champ.
- `CORE:PLUGIN_IN_USE` {#core-plugin-in-use} `engine.unuse` rejeté parce qu'un plugin installé exige encore ce plugin ou l'un de ses services.
- `CORE:PLUGIN_EXTENSION_API_MISMATCH` {#core-plugin-extension-api-mismatch} `engine.use` a rejeté une extension parce qu'une base installée a un majeur d'API d'extension différent, un mineur plus bas, ou aucune. `mismatches` liste chaque base. `setup` n'a pas été appelé et rien n'est parti sur `engine.errors`.
- `CORE:PLUGIN_OPTIONS_INVALID` {#core-plugin-options-invalid} `engine.use` a rejeté un plugin dont `validateOptions()` a renvoyé des problèmes. `setup` n'a pas été appelé et rien n'est parti sur `engine.errors`. Le message liste une ligne par problème.
- `CORE:PLUGIN_PROVIDE_DUPLICATE` {#core-plugin-provide-duplicate} `engine.use` a rejeté un plugin qui déclare dans `provides` une clé déjà tenue par un plugin installé, par un plugin en cours d'installation ou par le moteur. `owner` est le nom de ce plugin, ou `<engine>`.
- `CORE:PLUGIN_PROVIDE_UNDECLARED` {#core-plugin-provide-undeclared} `provide` sur le moteur de `setup` a reçu une clé que le plugin n'a pas déclarée dans `provides`. L'erreur part du moteur de `setup`, donc `setup` échoue par le chemin normal.
- `CORE:PLUGIN_PROVIDE_MISSING` {#core-plugin-provide-missing} `setup` s'est terminé sans fournir toutes les clés déclarées dans `provides`. Le plugin est retiré et `teardown` s'exécute. Aucun `CORE:PLUGIN_SETUP_ERROR` n'est émis.
- `CORE:TWEEN_POOL_EXHAUSTED` {#core-tween-pool-exhausted} Levée par `TweenPool.claim`, et par `useSequence` quand une étape d'attente ne peut pas prendre un emplacement parce que le pool `'drop'` est épuisé.
- `CORE:WASM_GLUE_MISMATCH` {#core-wasm-glue-mismatch} `checkGwenModule` rejette un module compilé qui ne correspond pas à sa glue. `init` appelle ce contrôle avant d'acquérir une instance (#263).

  | `reason`      | Sens                                                                    | `expected`                     | `actual`                                                                                  |
  | ------------- | ----------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------- |
  | `build`       | Les ids de build diffèrent, ou `gwen.build` est absent ou répété.       | `buildId` de la glue.          | Texte de la section, `<no gwen.build section>`, ou `<n gwen.build sections>`.             |
  | `fingerprint` | Les empreintes diffèrent. Une section absente ou répétée est `CORE:WASM_ABI_MISMATCH`. | Empreinte de la glue.          | Texte de la section.                                                                                  |
  | `exports`     | Un nom de `rawExports` n'est pas un export du module.                   | Noms manquants joints par `,`. | `<absent>`                                                                                |
  | `imports`     | Le module importe un nom absent du contrat.                             | `<not in contract>`            | Ces noms joints par `,`.                                                                  |

- `CORE:WASM_ABI_MISMATCH` {#core-wasm-abi-mismatch} Lancé par `init` quand `gwen.fingerprint` du binaire n'a pas un seul nombre `abi`, ou un nombre autre que celui attendu par ce paquet. `expected` est ce nombre. `actual` est le nombre, ou `null`. Le contrôle a lieu avant la comparaison de glue et avant toute instance (#712).
- `CORE:ENGINE_DISPOSED` {#core-engine-disposed} Lancé par `createEngineLocal().get()` quand il créerait une valeur après le début de la libération par `engine.stop()`, et par `WasmBridgeImpl` après `engine.stop()`.
- `CORE:WASM_CAPACITY_EXHAUSTED` {#core-wasm-capacity-exhausted} Lancé par `initWasm`, depuis les fournisseurs d'instance (`packages/core/src/engine/wasm-instance-provider.ts:57`), quand `glue.initSync` lève un `RangeError` ou une valeur qui n'est pas une `Error` (`packages/core/src/engine/wasm-instance-provider.ts:58`). Le message est `Cannot create another WASM instance (mode "${mode}", ${live} live).` (`packages/core/src/engine/wasm-instance-provider.ts:61`). `cause` est la valeur levée (`packages/core/src/engine/wasm-instance-provider.ts:64`). En développement, `hint` est `Use wasmInstance: "shared", fewer engines per process, or worker threads.` (`packages/core/src/engine/wasm-instance-provider.ts:65`). Les recours sont `wasmInstance: "shared"`, moins de moteurs par processus, ou des worker threads. `mode` ne vaut `"auto"` que si l'instance du pool elle-même ne peut pas être créée (`packages/core/src/engine/wasm-instance-provider.ts:185`) ; sinon `auto` rejoint le pool.
- `CORE:INVALID_ENGINE` {#core-invalid-engine} Lancé par `createEngineLocal().get()` quand l'argument n'est pas un moteur.
- `CORE:ENGINE_LOCAL_REENTRANT` {#core-engine-local-reentrant} Lancé par `createEngineLocal().get()` quand `init` relit le même local pour le moteur qu'il construit.

### CORE:SCENE_UNKNOWN {#core-scene-unknown}

Cause. Une navigation nomme une scène non enregistrée. Fix. Vérifiez le nom passé à `push`, `replace` ou `redirect`. Le message liste les scènes enregistrées.

### CORE:SCENE_REPLACE_OVERLAY {#core-scene-replace-overlay}

Cause. `replace` (ou une redirection de garde) vise une scène déclarée avec `overlay`. Fix. Ouvrez un overlay avec `push`. `replace` sert aux scènes normales.

### CORE:SCENE_NAV_AWAIT_IN_HANDLER {#core-scene-nav-await-in-handler}

Cause. Une navigation demandée dans `onEnter` ou `onExit` y est attendue. Elle s'exécute après la fin de ce rappel : l'attente ne finirait jamais. Fix. Appelez `push` / `replace` / `back` sans `await` dans `onEnter` et `onExit`.

### CORE:SCENE_KEEPALIVE_OVERLAY {#core-scene-keepalive-overlay}

Cause. Une scène pose `keepAlive` et `overlay`. Fix. Retirez l'un des deux. Un overlay se ferme, il n'est jamais gardé.

### CORE:SCENE_GUARD_LOOP {#core-scene-guard-loop}

Cause. Les gardes `canEnter` ont redirigé plus de 8 fois dans une navigation. Fix. Cassez le cycle : une des gardes doit rendre `true` ou `deny()`.

### CORE:SCENE_SPAWN_IN_FACTORY {#core-scene-spawn-in-factory}

Cause. `spawn()` ou `spawnOnce()` d'une poignée `useActor()`, `acquire()` d'un pool, `load()` d'un layout, ou un `useLayout()` qui charge aussitôt, a été appelé pendant l'exécution d'une fabrique de scène. Les acteurs d'une scène sont installés après l'exécution de sa fabrique. Le message nomme la scène. Fix. Créez dans `onEnter`. `useActorPool()` et `useLayout(layout, { lazy: true })` peuvent être appelés dans la fabrique : ils ne rendent qu'une poignée. Un système ou un hook `onUpdate` peut créer une fois la scène démarrée.

### CORE:PREFAB_SET_UNKNOWN_COMPONENT {#core-prefab-set-unknown-component}

Cause. `set(Component, patch)` ou `set.row(Component)` dans un `init` de prefab a reçu un composant que le prefab n'a pas. Les types le refusent ; du JavaScript non typé ou un cast atteint la vérification. Au spawn, le message nomme le composant et ceux du prefab, et rien n'est créé. À la réutilisation d'un pool, `init` a écrit un composant que le slot n'a plus, car une vie précédente l'a retiré : le message nomme le premier dans l'ordre du prefab, rien n'est écrit et le slot est gardé. Le message nomme le prefab nommé et l'acteur. Fix. Ajoutez le composant à la liste du prefab, ou écrivez-le dans la fabrique de l'acteur. Dans un pool, ne retirez pas les composants du prefab d'un acteur du pool, ou écrivez ce composant dans `onReset` après l'avoir rajouté.

### CORE:PREFAB_INIT_ASYNC {#core-prefab-init-async}

Cause. Un `init` de prefab a rendu une promesse, ou son `set` a été appelé après le retour d'`init`. `init` tourne avant que l'entité existe et doit être synchrone. Rien n'est créé dans le cas de la promesse. Le message nomme le prefab nommé et l'acteur. Fix. Déplacez le travail asynchrone dans `onStart`, et écrivez le résultat avec `useComponent`.

### CORE:SPAWN_POSE_3D_UNAVAILABLE {#core-spawn-pose-3d-unavailable}

Cause. Un `init` de prefab a appelé `set.at3d(x, y, z)` sur un moteur `physics2d`, qui n'a pas de transform 3D. `init` lève : rien de ce qu'il a posé n'est écrit. Le message nomme le prefab nommé et l'acteur. Fix. Utilisez `set.at(x, y, rotation)` sur un moteur 2D.

### CORE:ACTOR_SPAWN_AFTER_SCOPE_END {#core-actor-spawn-after-scope-end}

Cause. `spawn()` / `spawnOnce()` d'une poignée `useActor()`, `acquire()` d'un pool, `spawn()` d'une poignée `usePrefab()`, `useChildren().add()` ou `load()` d'un layout a été appelé après la fin de la portée qui a créé la poignée (ou de toutes les portées qui ont demandé le pool) (`reason` `"disposed"`), ou pendant qu'elle dort sous une autre scène (`reason` `"asleep"`). Le message nomme la portée. Pour un pool, le refus ne vient que lorsqu'aucune portée qui l'a demandé n'est vivante : un propriétaire éveillé suffit. `init` ne tourne pas ; rien n'est créé. Fix. Créez dans `onEnter`, un système ou un acteur de cette portée, ou arrêtez le minuteur dans `onExit`. Une nouvelle entrée de la scène crée une nouvelle poignée.

### CORE:ACTOR_NAME_DUPLICATE {#core-actor-name-duplicate}

Cause. `engine.use()`, une scène ou une zone a installé un acteur dont le nom est déjà tenu sur ce moteur par un autre `defineActor`. La nouvelle définition n'est pas installée. En dev, un `spawn()` d'une définition d'un autre fichier que rien n'a installée est refusé aussi. La même définition réutilisée n'est pas un second acteur. Une fonction qui appelle `defineActor` (une factory de scène, un utilitaire) crée une nouvelle définition à chaque appel. En dev, deux fichiers qui définissent le nom sont refusés, sauf si le fichier de la définition qui tourne ne le définit plus ou si plus rien ne l'importe : c'est un déplacement, et le nouveau code tourne. Le dev peut ne pas refuser jusqu'au rechargement de la page : après un enregistrement, une seconde définition du même fichier, ou d'un paquet construit sans ses fichiers, peut passer pour le code enregistré. La release refuse toujours. Fix. Une valeur se partage par import, un nom par préfixe : importez la définition unique là où vous voulez cet acteur, ou renommez l'autre, par exemple avec un préfixe comme `platformer:`. Appelez `defineActor` une seule fois, au niveau du module. Si vous déplacez l'acteur, enregistrez aussi l'ancien fichier.

### CORE:FEATURE_DISABLED {#core-feature-disabled}

Cause. Une fonction est utilisée alors que son drapeau de build est coupé. Fix. Mettez `features.<feature> = true` dans gwen.config.ts.

### CORE:ZONE_OPTIONS {#core-zone-options}

Cause. `defineZone` a reçu un nom qui n'est pas une chaîne non vide, une `area` absente ou qui contient un nombre non fini ou une taille négative, ou un `setup` qui n'est pas une fonction. Le message nomme la zone et le champ fautif. Une taille de 0 et un nom déjà pris par une autre zone sont acceptés. `useZones` a reçu un `loadDistance` sous 0, un `unloadDistance` sous `loadDistance`, un `maxLoading` sous 1, ou une zone listée deux fois. Le message donne les valeurs reçues ou le nom de la zone. Fix. Passez un nom en chaîne non vide, une `area` de `x`, `y` finis et de tailles à 0 ou plus, et une fonction `setup`. Pour `useZones`, passez un `loadDistance` de 0 ou plus, un `unloadDistance` au moins égal à `loadDistance`, un `maxLoading` de 1 ou plus, et listez chaque zone une seule fois.

### CORE:ZONE_UNKNOWN {#core-zone-unknown}

Cause. Un appel du streamer nomme une zone qui n'est pas dans sa liste. Le message liste les zones connues. Fix. Vérifiez le nom de zone passé à l'appel, et ajoutez la zone à la liste du streamer.

### CORE:ZONE_LOAD_FAILED {#core-zone-load-failed}

Cause. Le `load` d'une zone a été rejeté ou a levé, son `setup` a levé, ou un layout créé dans `setup` n'a pas chargé. L'erreur va sur le bus d'erreurs avec la source `zone:<name>`. La zone est `failed` et ne construit rien. Elle est retentée quand le focus est sorti de `unloadDistance` puis revient. Fix. Lisez la cause dans le message et corrigez le `load` ou le `setup` de cette zone.

### CORE:ZONE_UNLOAD_FAILED {#core-zone-unload-failed}

Cause. Un nettoyage de zone a levé pendant le déchargement. L'erreur va sur le bus d'erreurs avec la source `zone:<name>`. Les autres nettoyages s'exécutent quand même. Fix. Lisez la cause dans le message et corrigez le rappel `onUnload` ou le nettoyage qui a levé.

### CORE:ZONE_UNLOADED {#core-zone-unloaded}

Cause. Une attente de `pin()` a été rejetée parce que la zone s'est déchargée avant d'être active. Fix. Épinglez la zone de nouveau, ou attendez que la zone soit voulue avant d'appeler `pin()`.

### CORE:ZONE_HOOK_FAILED {#core-zone-hook-failed}

Cause. Un écouteur de `zone:status` a été rejeté. L'erreur va sur le bus d'erreurs avec la source `zone:<name>`. La zone n'est pas touchée. Fix. Lisez la cause dans le message et corrigez l'écouteur de `zone:status`.
<!-- errors-table:end CORE -->

## @gwenjs/kit

<!-- errors-table:start KIT | node scripts/errors-table.mjs --write -->
- `KIT:MODULE_INVALID` {#kit-module-invalid} Levé par `defineGwenModule()` quand `meta`, `meta.name`, `meta.configKey`, `meta.version`, `defaults`, `setup` ou `validate` est invalide. `fields` liste chaque chemin en échec. Le message nomme ces champs.
- `KIT:SOURCE_TRANSFORM_INVALID` {#kit-source-transform-invalid} Levé par `kit.addSourceTransform` quand `run` n'est pas une fonction, quand `name` n'est pas `<namespace>:<transform>` en minuscules, ou quand l'espace de noms est `gwen`. Le message est `Source transform "<name>" is invalid: <reason>.` (`packages/app/src/app.ts`).
- `KIT:SOURCE_TRANSFORM_DUPLICATE` {#kit-source-transform-duplicate} Levé par `kit.addSourceTransform` quand ce nom est déjà enregistré. Le message nomme le premier module : `Source transform "<name>" is already registered by module "<first>".` (`packages/app/src/app.ts`).
- `KIT:VITE_PLUGIN_INVALID` {#kit-vite-plugin-invalid} Levé par `kit.addVitePlugin` quand la valeur n'est pas un objet avec un `name` chaîne non vide : une liste, une promesse, `false`, ou un plugin sans nom. Le message est `kit.addVitePlugin() takes one Vite plugin, an object with a name. It received <value>. Call it once for each plugin, or use kit.extendViteConfig(() => ({ plugins: [...] })).` (`packages/app/src/kit-validators.ts`).
- `KIT:FEATURE_DISABLED_INVALID` {#kit-feature-disabled-invalid} Levé par `featureDisabled(namespace, feature, what)` quand `namespace` n'est pas une clé de `GWEN_ERROR_NAMESPACES` (un nom hérité comme `toString` ou `__proto__` ne compte pas), ou quand `namespace`, `feature` ou `what` est une chaîne vide. Le message nomme l'argument et la valeur reçue. Le helper ne construit `<NAMESPACE>:FEATURE_DISABLED` que pour un espace de noms que la table contient.
<!-- errors-table:end KIT -->

<!-- errors-table:start SCHEMA | node scripts/errors-table.mjs --write -->
<!-- errors-table:end SCHEMA -->

## @gwenjs/app

<!-- errors-table:start APP | node scripts/errors-table.mjs --write -->
### APP:MODULE_SETUP_FAILED {#app-module-setup-failed}

Cause. Le `setup()` d'un module a levé une erreur. `cause` est cette erreur. Fix. Lisez le message de `cause` et corrigez le setup du module.

### APP:MODULE_LOAD_FAILED {#app-module-load-failed}

Cause. Le paquet ou le fichier du module n'a pas pu être importé, l'import échoue à la validation du module (`cause` est `KIT:MODULE_INVALID` et nomme les champs). Un paquet sans export `./module` est `APP:MODULE_ENTRY_MISSING`. Fix. Vérifiez le nom et que le paquet est installé. En développement, un paquet manquant indique de lancer `gwen add <name>`.

### APP:MODULE_ENTRY_MISSING {#app-module-entry-missing}

Cause. Un paquet de module ne déclare pas d'export `./module`. Le message nomme le paquet. Fix. Exportez `./module` (`defineGwenModule`), ou retirez le paquet de `modules`.

### APP:PLUGIN_NOT_DECLARATIVE {#app-plugin-not-declarative}

Cause. `kit.addPlugin()`, ou `resolveGwenConfig` pour une entrée de `plugins` ou de `logger.providers` dans `gwen.config.ts` (chemin `plugins.0` dans le message), a reçu quelque chose qui n'est pas une `PluginDeclaration { src, export?, name?, options?, optionsFrom?, requires?, provides?, devOnly? }` (une instance, une fonction, ou un objet sans `src` de type chaîne), ou `name` n'est pas une chaîne non vide, ou les `options` ne sont pas sérialisables en JSON (message `Plugin declaration "<src>" has options that are not JSON-serializable.`), ou `options` et `optionsFrom` sont tous deux fournis (message `Plugin declaration "<src>" has both options and optionsFrom.`), ou `optionsFrom` n'est pas une chaîne non vide ni un objet simple de chaînes non vides (message `Plugin declaration "<src>" has an optionsFrom that is not a non-empty string or a map of non-empty strings.`), ou `requires` ou `provides` a une forme invalide (`requires` est un objet de listes `plugins`, `services` et `optional` ; une entrée de `plugins` est une chaîne ou `{ name, extensionApi: { major, minor } }` avec `major` entier à partir de 1 et `minor` entier à partir de 0 ; `provides` est une liste de chaînes). L'échec de `kit.addPlugin()` est enveloppé dans `APP:MODULE_SETUP_FAILED`, dont le `cause` est cette erreur. L'échec de la config est levé tel quel, sans enveloppe. Fix. Déclarez le paquet et son export, `kit.addPlugin({ src: "<pkg>", export: "<Factory>", options })`, et ne passez que des données JSON.

### APP:PLUGIN_REQUIREMENT_MISSING {#app-plugin-requirement-missing}

Cause. Une déclaration liste un nom de `requires.plugins` qu'aucun plugin de bootstrap, plugin de config, déclaration antérieure (par son `name`) ou fournisseur du framework n'installe. Une déclaration `devOnly` n'installe pas ce nom pour une déclaration sans `devOnly`. Le message est `Module "<module>" requires plugin "<name>", which no module or config plugin installs.` Une déclaration sans `name` n'installe rien pour cette vérification. Le build ne charge pas le code des plugins et ne vérifie pas l'API d'extension : `engine.use()` le fait à l'exécution. Fix. Ajoutez le module du plugin de base avant le module d'extension dans `modules`, et donnez à sa déclaration un `name` égal au nom du plugin.

### APP:PLUGIN_REQUIREMENT_ORDER {#app-plugin-requirement-order}

Cause. Une déclaration requiert un fournisseur qu'une déclaration plus tardive enregistre. Le message est `Module "<consumer>" requires "<name>", which module "<provider>" declares later.` Le build insère lui-même un fournisseur du framework, et garde celui que l'auteur a déclaré plus tôt. Il ne réordonne jamais les modules de l'auteur. Fix. Placez le module fournisseur avant le consommateur dans `modules`, ou, quand c'est un fournisseur du framework comme `camera-core`, retirez-le : le build l'insère. Un plugin de base qui n'est pas un fournisseur du framework ne peut qu'être déplacé.

### APP:SERVICE_PROVIDER_MISSING {#app-service-provider-missing}

Cause. Une déclaration liste une clé `requires.services` obligatoire que ni un module, ni un plugin de config, ni un plugin de bootstrap, ni une clé du moteur, ni un fournisseur du framework ne fournit. Une clé de moteur `dev` ne compte que pour une déclaration `devOnly`, et un fournisseur `devOnly` ne satisfait pas une déclaration sans `devOnly`. Le message est `Module "<module>" requires service "<key>", which no module, config plugin or framework provider installs.` Fix. Ajoutez le module qui fournit la clé (sa déclaration porte `provides`), ou déplacez la clé dans `requires.optional` si le plugin fonctionne sans elle.

### APP:CONFIG_LOAD_FAILED {#app-config-load-failed}

Cause. Aucun `gwen.config.ts` (ou `.js` / `.mjs` / `.cjs`) n'a été trouvé, le fichier n'a pas d'export par défaut, ou le fichier a levé une erreur au chargement. Fix. Ajoutez le fichier de config, ajoutez `export default defineConfig({...})`, ou corrigez l'erreur de syntaxe nommée dans le message. Quand le fichier a levé, le message contient cette erreur et `cause` est cette erreur, sauf si Node n'a pas pu lire le fichier pour une autre raison : `cause` est alors l'erreur de Node.

### APP:CONFIG_INVALID {#app-config-invalid}

Cause. Un champ ne correspond pas à la forme attendue. `resolveGwenConfig` signale un champ de moteur, un `engine` ou un `logger` qui n'est pas un objet, une entrée de module en tuple, et une forme de variante. `resolveGwenConfig` signale aussi une valeur qui n'est pas du JSON dans une clé que le navigateur lit : une instance ou une fonction dans `plugins.0` ou `logger.providers.0`, une instance de classe dans `viewports`, et `screen.sizeProvider`. `GwenApp.setupModules` signale une clé top-level inconnue, une section de module qui n'est pas un objet, un problème de `validate`, et une valeur qui n'est pas sérialisable en JSON, y compris un cycle ou `undefined` dans un tableau. Le message nomme le chemin, la forme attendue et la valeur reçue. Un chemin de fichier vide s'écrit `Invalid gwen.config:` sans parenthèses. Fix. Utilisez une valeur nommée par le message.

### APP:CONFIG_CONFLICT {#app-config-conflict}

Cause. Dans `GwenApp.setupModules`, deux modules déclarent des builds du noyau différents dans `meta.coreBuild.id`, un `engine.variant` explicite diffère du build du noyau déclaré, deux modules partagent un `configKey`, un `configKey` est réservé, ou deux modules, aucun au-dessus de l'autre, donnent deux valeurs à une option d'un module qu'ils apportent ou changent un de ses emplacements de deux façons. Le message nomme les deux côtés. Fix. Chargez des modules qui déclarent le même build du noyau, ou retirez le module qui en déclare un autre. Réglez `engine.variant` sur le build du noyau déclaré, ou retirez-le. Gardez un seul propriétaire par `configKey`. Pour deux valeurs ou deux changements, écrivez la ligne que donne le message.

### APP:PACKAGE_ISSUES {#app-package-issues}

Cause. Un kit n'a pas une de ses dépendances paires, ou elle est fausse : un plugin que le jeu ne liste pas ou n'a pas installé, une version hors de la plage du kit, ou deux copies. Un emplacement optionnel allumé compte aussi : son `package` est absent ou non listé, ou c'est une dépendance paire optionnelle hors plage ou en deux copies. `GwenPackageError.packages` porte ces problèmes, et le message a une ligne pour chacun. `GwenApp.setupModules` la lève avant tout `setup`. `loadRawGwenConfig` la lève quand la config ne se charge pas parce qu'un tel paquet est absent ; `cause` est alors l'erreur de Node. Fix. Lancez la commande de la ligne, ou changez la version qu'elle nomme, ou, pour un emplacement optionnel, écrivez la ligne qui le coupe. Une dépendance paire optionnelle absente n'est pas une erreur quand aucun emplacement allumé n'en a besoin. Une version hors plage n'est pas une erreur quand le jeu a nommé cette copie (un chemin, une URL, un dist-tag ou un override) : `GwenApp.packageIssues` la liste. Les kits sont ceux que le jeu liste avec `gwen.type: "kit"` et les modules qui apportent des modules. Un kit est trouvé par son `meta.name`, à côté du module qui l'apporte, puis depuis le jeu : un kit que le jeu ne liste pas n'est vérifié que si `meta.name` est son nom npm.
<!-- errors-table:end APP -->

## @gwenjs/vite

<!-- errors-table:start VITE | node scripts/errors-table.mjs --write -->
### VITE:SCENE_NAME_UNRESOLVED {#vite-scene-name-unresolved}

Cause. `scanScenes` (`packages/vite/src/scanners/index.ts:139`) a lu un fichier sous `src/scenes/` dont le nom de scène n'est pas un littéral. Le message est `Scene file "${rel}" has no literal scene name.` (`packages/vite/src/scanners/index.ts:158`). Un fichier dont le nom commence par `_` ou `.` est ignoré (`packages/vite/src/scanners/index.ts:147`). Fix. Appelez `defineScene` avec un littéral, ou préfixez un fichier d'aide par `_`.

### VITE:SCENE_NAME_DUPLICATE {#vite-scene-name-duplicate}

Cause. Deux fichiers de scène déclarent le même littéral. Le message est `Scene name "${sceneName}" is declared in "${previous}" and "${rel}".` (`packages/vite/src/scanners/index.ts:173`). Fix. Donnez à chaque fichier son propre littéral.

### VITE:MAIN_SCENE_UNKNOWN {#vite-main-scene-unknown}

Cause. `resolveMainScene` (`packages/vite/src/scanners/index.ts:203`) a reçu un `mainScene` qui n'est pas un nom découvert. Le message liste ces noms (`packages/vite/src/scanners/index.ts:212`). Sans `mainScene`, la première scène découverte est utilisée (`packages/vite/src/scanners/index.ts:224`). Fix. Réglez `mainScene` sur un nom découvert sous `src/scenes/`.

### VITE:TRANSFORM_PARSE_FAILED {#vite-transform-parse-failed}

Cause. `parseModule` n'a pas pu analyser le module. Le message commence par l'id, la ligne et la colonne, toutes deux à base 1. `loc.column` est à base 0, comme Vite la lit. Les scanners de `@gwenjs/vite/scanners` le lèvent pour un fichier qu'ils ne peuvent pas analyser (`packages/vite/src/scanners/read.ts:45`). Pour un fichier qu'ils ne peuvent pas lire, le message est `<file> could not be read.` et `cause` est l'erreur Node (`packages/vite/src/scanners/read.ts:39`). Fix. Corrigez l'erreur de syntaxe ; le build GWEN ne saute jamais un module qu'il ne peut pas analyser.

### VITE:TRANSFORM_EDIT_CONFLICT {#vite-transform-edit-conflict}

Cause. Deux unités éditent des plages qui se chevauchent dans un module. Le message nomme les deux unités et les plages. Une insertion exactement au début ou à la fin d'une autre édition n'est pas un chevauchement. Deux insertions au même offset suivent l'ordre du registre. Fix. Déplacez une édition pour que les plages ne se chevauchent plus.

### VITE:TRANSFORM_UNSUPPORTED {#vite-transform-unsupported}

Cause. Sites de levée. `register()` et `registerKit()` ont été appelés après le `buildStart` de `gwen:transform-pipeline`. `register()` et `registerKit()` ont été appelés avec une unité différente sous un nom déjà pris. Le message est `register() was called with a different unit named …`. `useActor(Y)` dans un factory d'acteur, quand `Y` n'est pas une liaison de portée module, ou quand `Y` est un `const`, un `let`, un `var` ou une `class` déclaré après cet acteur. Une transformation de kit a levé, averti, ou jeté un code dont le préfixe est réservé au framework, ou dont le texte n'est pas `NAMESPACE:REASON`. `emitAsset` pendant le serve. Le message est `emitAsset is only available in a build.` (`packages/vite/src/pipeline/kit-transform.ts:266`). Fix. `register()` et `registerKit()` sont acceptés jusqu'au `buildStart`, par exemple depuis le `configResolved` de n'importe quel plugin. Enregistrez un seul objet d'unité par nom. Déclarez `Y` à la portée du module, avant l'acteur, ou passez-le par les arguments du factory. Depuis une transformation de kit, utilisez un code tel que `TINT:UNKNOWN_COLOR`. `emitAsset` est réservé au build ; sautez-le en mode serve.

### VITE:TRANSFORM_UNIT_FAILED {#vite-transform-unit-failed}

Cause. Une unité du pipeline a levé une valeur qui ne passait pas par `ctx.raise`. Le message est `Transform "<name>" failed on <id>.` (`packages/vite/src/pipeline/kit-transform.ts`). `cause` est la valeur levée. L'enveloppe couvre les unités intégrées et les transformations de kit. Un `check` de `constantCalls` qui renvoie une promesse donne aussi ce code, avec son propre message : ``<rule>: `check` returned a promise, it must be synchronous.`` Fix. Levez une `GwenError` depuis l'unité, ou corrigez le jet.

### VITE:WASM_MODULE_DUPLICATE {#vite-wasm-module-duplicate}

Cause. `gwen:wasm-modules-dts` lève ce code quand deux appels `loadWasmModule` donnent deux types différents à un même nom. Le message est `loadWasmModule name "<name>" is declared with two types (<file>:<line>, <file>:<line>).` avec des chemins relatifs à la racine du projet (`packages/vite/src/plugins/wasm-modules-dts.ts`). L'erreur est levée avant toute écriture : le `wasm-modules.d.ts` précédent reste en place. La ligne `Fix:` n'est présente que si `NODE_ENV` n'est pas `production`. Fix. Donnez un seul type à chaque nom, ou renommez l'un des modules.

### VITE:VARIANT_REQUIRED {#vite-variant-required}

Cause. `gwen:variant-guard` lève ce code pour un module sous la racine du projet qui importe par valeur un paquet, ou un sous-chemin de celui-ci, dont l'entrée `./module` déclare un build du cœur dans `meta.coreBuild.id` (`packages/vite/src/transforms/package-build.ts#createPackageBuildLookup`). Le build résolu n'est pas celui déclaré, ou le paquet n'est pas dans `modules` et n'est apporté par aucun module (`packages/vite/src/transforms/variant-guard.ts:173-205`). Un import par valeur est `import`, `export ... from`, `export * from`, `import("littéral")` avec une chaîne ou un gabarit sans substitution, et `import x = require("littéral")` (`packages/vite/src/transforms/variant-guard.ts:79-106`). `import type`, `export type` et une liste faite seulement de spécificateurs `type` sont permis. `import "pkg"` et `import {} from "pkg"` sont des imports par valeur (`packages/vite/src/transforms/variant-guard.ts:52-56`). Jamais vérifiés : un paquet absent, sans entrée `./module`, sans déclaration de build ou qui déclare `light`, et un spécificateur qui n'est pas un nom de paquet nu (`packages/vite/src/transforms/package-build.ts:40-146`). Les appels `require()`, `import(name)` à source calculée et les modules hors de la racine du projet ne sont pas vérifiés (`packages/vite/src/transforms/variant-guard.ts:168-171`). Le message nomme le fichier qui importe, le paquet, le variant et le module à déclarer ; pour un paquet absent de `modules`, il donne aussi l'import et l'entrée de `modules`. L'unité s'exécute dans `vite dev` et `vite build`. `gwen()` l'enregistre une fois la config résolue (`packages/vite/src/index.ts:237`). `gwenVitePlugin()` n'a pas de config résolue et ne l'enregistre pas (`packages/vite/tests/transform-pipeline/variant-guard.test.ts:284`). La ligne `Fix:` n'est présente que si `NODE_ENV` n'est pas `production` (`packages/vite/src/pipeline/dev-hint.ts:7`). Fix. Ajoutez le paquet, ou un kit qui l'apporte, à `modules` dans `gwen.config.ts`, ou retirez l'import. Utilisez `import type` quand seul un type est nécessaire.

### VITE:MODULE_NOT_LISTED {#vite-module-not-listed}

Cause. `gwen:variant-guard` lève ce code pour un module sous la racine du projet qui importe par valeur un paquet, ou un sous-chemin de celui-ci, qui exporte `./module` et que rien n'installe (`packages/vite/src/transforms/unlisted-module.ts#createUnlistedCheck`). Le paquet est trouvé comme Node le trouve, de la racine vers le haut. Est installé : un module du jeu, listé ou apporté, par son nom de paquet ou son `meta.name` ; le paquet du `src` d'une déclaration de plugin, des `plugins` de la config, de `logger.providers` ou d'un `addPlugin` de module ; un paquet qu'un fichier de plugin du dossier des plugins locaux (`localPluginsDir`) importe par valeur ; `@gwenjs/app` et ses `dependencies`. Tant qu'un de ces fichiers de plugin ne s'analyse pas, rien n'est refusé : ce fichier lève sa propre erreur. Un paquet avec `"gwen": { "moduleOptional": true }` passe quand chacun de ses pairs requis qui a un module est installé. Un `./module` sans `meta.name` sur son export par défaut n'est pas un module. Jamais refusés : un import de type seul, un fichier hors de la racine ou dans `node_modules`, `gwen.config.ts`, un fichier nommé `.test.` ou `.spec.`, et tout sous Vitest. Le dossier du fichier qui importe ne compte pas. Le message nomme le fichier, le paquet et les lignes à ajouter. Il propose `plugins` pour un paquet qui n'est pas un kit (`"gwen": { "type": "kit" }`). Pour un paquet facultatif, il nomme chaque pair manquant avec ses lignes, et aussi les lignes d'un kit. Quand un slot facultatif du paquet est `off`, le message ajoute le module qui l'apporte et ce qui le désactive : l'écriture du jeu, que vous pouvez retirer, ou un module au-dessus. Fix. Ajoutez `import x from "<paquet>/module"` et `modules: [x()]` à `gwen.config.ts` pour chaque paquet que le message nomme, ou `plugins: [{ src: "<paquet>", export: "<its plugin>" }]` pour un plugin seul, avec le nom que le paquet exporte, ou retirez l'import. Utilisez `import type` quand seul un type est nécessaire.

### VITE:HOT_PATH_LOOKUP {#vite-hot-path-lookup}

Cause. `gwen:hot-path-warn` journalise cet avertissement de build, jamais une erreur, quand `useQuery`, `useService` ou `useWasmModule` est appelé dans la fonction passée à `onBeforeUpdate`, `onUpdate`, `onAfterUpdate` ou `onRender`. Cette fonction s'exécute à chaque frame, donc la recherche aussi. L'unité journalise une fois par site d'appel et ne modifie jamais la source (`packages/vite/src/transforms/hot-path-warn.ts:94`). Le message nomme la fonction GWEN résolue, pas un alias local. La ligne `Fix:` n'est présente que si `NODE_ENV` n'est pas `production` (`packages/vite/src/pipeline/dev-hint.ts:7`). Fix. Appelez la recherche une fois dans le setup du `defineSystem` ou du `defineActor` et utilisez la valeur capturée dans le callback. Pour un service qui peut être absent ou remplacé, gardez `optionalService(engine, key)` depuis le setup et lisez `.current` dans le callback. Mettez `// @gwen-no-optimize` au-dessus de l'instruction, de l'appel de frame (`onUpdate(...)`) ou de la première instruction du module pour faire taire l'avertissement volontairement.

### VITE:CHUNK_LOOP_NOT_HOISTED {#vite-chunk-loop-not-hoisted}

Cause. `gwen:hoist-chunk-columns` journalise cet avertissement de dev, jamais une erreur, pour une boucle de lignes qu'il laisse telle quelle et qui lit `chunk.get(Def)` à chaque ligne hors d'un appel. Toute autre boucle reste silencieuse. Le message nomme la ligne et le code de la construction en cause, la raison et le changement à faire. Il est journalisé quand `NODE_ENV` n'est pas `production`, une fois par boucle : une transformation suivante du module ne le répète que si la boucle, cette construction ou la raison change. Il faut `optimizer` actif. Fix. Faites le changement nommé sur la ligne `Fix:`, ou mettez `// @gwen-no-optimize` au-dessus de la boucle de lignes pour la garder telle quelle.

### VITE:HMR_NO_BOUNDARY {#vite-hmr-no-boundary}

Cause. La page se recharge parce que la mise à jour ne peut pas être appliquée sur place. `recordNoBoundary` enregistre ce code quand Vite envoie `vite:beforeFullReload` et que la clé de rechargement est vide (`packages/vite/src/hmr/runtime.ts:148`). `applyHotUpdate` l'enregistre quand un export a été retiré ou renommé (`packages/vite/src/hmr/runtime.ts:262`) ou a changé de sorte (`packages/vite/src/hmr/runtime.ts:289`, `packages/vite/src/hmr/runtime.ts:298`). Il l'enregistre aussi quand le nom écrit d'un acteur, d'un système ou d'une zone exportés a changé dans une sauvegarde que son fichier accepte : aucun échange ne porte un nom vers un autre. Il l'enregistre aussi quand le nom de compteur (`actor-<n>`) d'un acteur exporté diffère après la sauvegarde : un tel acteur n'a pas de nom écrit, et la raison dit quoi écrire. Fix. Exportez des définitions GWEN depuis le module pour qu'il accepte la mise à jour, ou gardez les noms exportés et les noms d'acteurs, de systèmes et de zones. Un dossier avec `hmr: false` se recharge volontairement.

### VITE:HMR_FILE_LIST_CHANGED {#vite-hmr-file-list-changed}

Cause. `watchFileList` envoie ce code quand un fichier est ajouté ou retiré d'un dossier découvert (`packages/vite/src/hmr/server.ts:135`). `file` est le chemin relatif à la racine. La raison est `<file> was added` ou `<file> was removed`. Une modification d'un fichier déjà présent est laissée à Vite. Le runtime peut encore afficher la charge utile (`packages/vite/src/hmr/runtime.ts:92`). Fix. Laissez la page se recharger pour charger la nouvelle liste de fichiers.

### VITE:HMR_SCENE_SET_CHANGED {#vite-hmr-scene-set-changed}

Cause. Le surveillant de scènes de `gwen()` envoie ce code quand les noms de scènes, la scène principale, ou les imports et enregistrements du module des scènes diffèrent de la base prise dans `buildStart` (`packages/vite/src/index.ts:362`, `packages/vite/src/index.ts:461`). `file` est le chemin relatif du fichier de scène modifié. La raison est `the scene set changed: added "x", removed "y"` `the main scene changed from "a" to "b"` ou `the scene set changed: a scene changed its export` (`packages/vite/src/index.ts:157`, `packages/vite/src/index.ts:150`). `reloadCodeOf` associe encore `scene-set-changed` (`packages/vite/src/hmr/runtime.ts:127`). Fix. Gardez le nom de la scène, ou laissez la page se recharger.

### VITE:HMR_COMPONENT_LAYOUT_CHANGED {#vite-hmr-component-layout-changed}

Cause. La disposition des champs d'un composant a changé. `reloadCodeOf` associe `component-layout-changed` (`packages/vite/src/hmr/runtime.ts:125`). `applyHotUpdate` compare les deux définitions avec `hotCompareComponent` (`packages/vite/src/hmr/runtime.ts:235`). Fix. Gardez les mêmes champs, ou rechargez pour reconstruire les lignes stockées.

### VITE:HMR_PLUGIN_IN_USE {#vite-hmr-plugin-in-use}

Cause. Un plugin qui ne nomme pas le plugin échangé requiert un service de celui-ci ou d'un plugin qui le nomme (`packages/core/src/hmr/hot-replace-plugin.ts:112`). Une scène, ou un plugin hors du plugin échangé et des plugins qui le nomment, a lu un de ces services (`packages/core/src/hmr/hot-replace-plugin.ts:121`). Le nom a changé alors qu'un plugin qui le requiert par son nom est installé (`packages/core/src/hmr/hot-replace-plugin.ts:116`). Rien n'a été retiré. `reloadCodeOf` associe `plugin-in-use` (`packages/vite/src/hmr/runtime.ts:129`). Fix. Retirez l'exigence de service, gardez le nom du plugin, ou laissez la page se recharger.

### VITE:HMR_EXTENSION_API_MISMATCH {#vite-hmr-extension-api-mismatch}

Cause. `engine.use` a rejeté un plugin qui requiert le plugin échangé, parce que l'API d'extension ne correspond plus. `hotReplacePlugin` renvoie `reload` avec `extension-api-mismatch` (`packages/core/src/hmr/hot-replace-plugin.ts:233`). `reloadCodeOf` l'associe (`packages/vite/src/hmr/runtime.ts:131`). Fix. Reconstruisez ce plugin pour la nouvelle API, ou laissez la page se recharger.

### VITE:HMR_PLUGIN_SWAP_FAILED {#vite-hmr-plugin-swap-failed}

Cause. Un plugin qui requiert le plugin échangé n'a pas pu être installé de nouveau (`packages/core/src/hmr/hot-replace-plugin.ts:233`), `engine.unuse` de ce plugin a été rejeté (`packages/core/src/hmr/hot-replace-plugin.ts:216`), ou le nouveau plugin n'a pas été installé alors qu'un tel plugin attendait (`packages/core/src/hmr/hot-replace-plugin.ts:152`). `reloadCodeOf` associe `plugin-swap-failed` (`packages/vite/src/hmr/runtime.ts:133`). Fix. Laissez la page se recharger.

### VITE:HMR_ENGINE_NOT_RUNNING {#vite-hmr-engine-not-running}

Cause. Le moteur ne tourne pas, donc un échange de plugin ne s'est pas terminé. `applyPluginUpdate` envoie ce code quand `engine` est indéfini (`packages/vite/src/hmr/runtime.ts:318`). `removeMember` renvoie la même raison quand le moteur n'est plus actif après le démontage d'un membre (`packages/core/src/hmr/hot-replace-plugin.ts:218`). `reloadCodeOf` associe `engine-not-running` (`packages/vite/src/hmr/runtime.ts:123`). Fix. Laissez la page se recharger pour que le moteur démarre avec le nouveau code.

### VITE:HMR_MODULE_CHANGED {#vite-hmr-module-changed}

Cause. `watchRestart` envoie ce code pour un fichier du dossier de modules locaux (`packages/vite/src/hmr/server.ts:155`). `gwen()` enregistre cette surveillance (`packages/vite/src/index.ts:482`). La raison est `<file> changed`, `<file> was added` ou `<file> was removed`. Le serveur redémarre après l'événement. La page enregistre la raison et ne se recharge pas d'elle-même (`packages/vite/src/hmr/runtime.ts:173`, indice `packages/vite/src/hmr/runtime.ts:107`). Fix. Laissez le serveur de développement redémarrer pour charger le nouveau module.

### VITE:HMR_CONFIG_CHANGED {#vite-hmr-config-changed}

Cause. `gwen()` envoie ce code quand `gwen.config.ts` est modifié, ajouté ou retiré (`packages/vite/src/index.ts:476`). La raison est `gwen.config.ts changed`, `gwen.config.ts was added` ou `gwen.config.ts was removed`. Le serveur redémarre après l'événement. La page enregistre la raison et ne se recharge pas d'elle-même (`packages/vite/src/hmr/runtime.ts:173`, indice `packages/vite/src/hmr/runtime.ts:109`). Un import de `gwen.config.ts` est relu au redémarrage et n'est pas surveillé. Un redémarrage du serveur de dev relit une config `.js`, `.mjs` ou `.cjs` sauvegardée et ses fichiers locaux. La sauvegarde d'une telle config ne lance pas encore de redémarrage. Seul un nouveau `gwen dev` relit ce que Node tient d'un paquet lié, un module ES qu'un fichier CommonJS importe ou requiert, et un fichier local `.mjs`, ou `.js` sous `type: module`, qu'importe une config `.ts`. Après un redémarrage, `import.meta.url` finit par une requête dans une config `.js` ou `.mjs` et dans les modules ES locaux qu'elle importe. Fix. Laissez le serveur de développement redémarrer pour lire la nouvelle config.

### VITE:HMR_WASM_REBUILT {#vite-hmr-wasm-rebuilt}

Cause. `watchWasm` envoie ce code quand le seul `gwen_core_bg.wasm` à côté de la fabrique que l'entrée de dev importe est réécrit (`packages/vite/src/hmr/wasm.ts:32`). La raison est `the <variant> WASM core was rebuilt (gwen_core_bg.wasm, <size> bytes)`. Un cœur lié dans l'espace de travail seulement : le surveillant de Vite ignore `node_modules`, donc un paquet installé n'est pas surveillé ; relancez le serveur de dev après une mise à jour. `gwen()` seulement (pas `gwenVitePlugin()`). Vite envoie aussi son propre `full-reload` pour le même fichier. Le runtime peut quand même afficher une charge utile qui porte le code (`packages/vite/src/hmr/runtime.ts:110`). Fix. Laissez la page se recharger pour charger le nouveau cœur.

### VITE:FEATURE_SCAN_TIMEOUT {#vite-feature-scan-timeout}

Cause. Le scan de `gwen:features` n'a fait aucun progrès pendant la limite d'inactivité (30 s) : aucun module n'a été analysé, enregistré ou marqué externe. `FeatureGraph#fire` (`packages/vite/src/features/graph.ts`) fait échouer le build et chaque module qui attend dans `settle` (`packages/vite/src/features/graph.ts`) lève cette erreur, y compris celui qui se met à attendre plus tard. Le message est `The scan of the build made no progress for <limit> ms. pending: <ids>. waiting: <ids>.` (`packages/vite/src/features/graph.ts`). `pending` liste les modules attendus ni analysés ni en attente. `waiting` liste les modules qui attendent la fin du scan. La ligne `Fix:` n'est présente que si `NODE_ENV` n'est pas `production`. Seul le build scanne : le serveur de dev n'attend jamais. Fix. N'attendez pas un module qui lit un drapeau de fonctionnalité depuis un hook d'un module pas encore analysé, par exemple `this.load` dans `transform`.

### VITE:FEATURE_OFF {#vite-feature-off}

Cause. Une fonctionnalité que la config met à `false` est quand même nécessaire. `resolveFeatures` (`packages/vite/src/features/flags.ts`) lève cette erreur pour un usage de celle-ci, avec `<file>:<line> uses <what>, but features.<name> is false in the config.`, et pour une fonctionnalité `false` qui suit une fonctionnalité active (`simulationHold` avec `hiddenHold` ou `scenes`, `scenes` avec une fonctionnalité de scène), avec `features.<name> is false in the config, but "<source>" is on: <cause>.` `planFeatures` (`packages/vite/src/features/flags.ts`) la lève pour la même paire `with` fixée avant le scan, et pour `scenes: false` alors que le projet a `src/scenes` (`src/scenes needs the feature "scenes", but features.scenes is false in the config.`). `FeatureGraph#record` (`packages/vite/src/features/graph.ts`) la lève pour un module lu après le scan qui utilise une fonctionnalité que le scan a écartée (`<file>:<line> uses <what>, but the "<name>" feature was left out: the scan was over when this module was read.`). Le plugin `gwen:features` (`packages/vite/src/plugins/features.ts`) vérifie chaque module à sa transformation, au build et sur le serveur de dev, et le build vérifie la fin du scan. Un usage que le scan ne fait que soupçonner n'est pas un usage. Les entrées de module de `GwenApp.features.list()` entrent dans `planFeatures`. Il lève cette erreur pour un module qui a besoin d'une fonctionnalité (un nom seul dans son `features`, ou `kit.useFeature`) quand la config la met à `false` (`The module "<m>" needs the feature "<f>", but features.<f> is false in the config.`). Pour une fonctionnalité qu'un module possède et qui suit une fonctionnalité active, `planFeatures` et `resolveFeatures` ajoutent le préfixe `The module "<m>" owns "<f>", which follows "<s>": ` au message ci-dessus. Les règles d'un module ne sont pas lues dans son propre paquet, dans les paquets qu'il liste, ni dans les chunks de l'optimiseur de dépendances. Un module met une fonctionnalité à off avec `off: true` dans son `features`. `planFeatures` lève cette erreur pour `features.<name>: true` contre lui (`features.<name> is true in the config, but the module "<m>" turns "<name>" off.`) et pour un module qui a besoin de la fonctionnalité (`The module "<n>" needs the feature "<f>", but the module "<m>" turns "<f>" off.`). `resolveFeatures` la lève pour un usage de celle-ci (`<file>:<line> uses <what>, but the module "<m>" turns "<f>" off.`). `features.<name>: false` contre lui n'est pas une erreur. L'indice nomme alors l'option du module, jamais `features.<name>: true`. L'erreur à l'exécution n'est pas couverte. Fix. Mettez la fonctionnalité à `true` dans `features` de `gwen.config.ts`, retirez `features.<name>: false`, retirez le module qui en a besoin, ou l'usage ou le dossier de scènes qui en a besoin. Quand un module la met à off, changez l'option du module qui la met à off, ou retirez l'usage ou le module qui en a besoin : `features.<name>: true` échoue contre lui.

### VITE:CONTRACT_ENTRY_MISSING {#vite-contract-entry-missing}

Cause. Un module importe un `#gwen/<entry>` qui n'est ni une entrée du cœur ni lié : aucun module listé dans `modules` ne l'implémente, ou le nom est mal écrit. `gwen:engine-entry` (`packages/vite/src/plugins/engine-entry.ts`) lève cette erreur au build et sur le serveur de dev, et arrête le scan des fonctionnalités du build : `VITE:FEATURE_SCAN_TIMEOUT` ne suit donc pas. Le message est `"#gwen/<entry>", imported by <file>, has no implementation. List in "modules" of gwen.config.ts a module that implements it.`, avec le fichier depuis la racine du projet ; un paquet pré-bundlé est nommé par son fichier d'entrée. Un `import type` de l'entrée n'est pas une erreur. Sous Vitest rien n'est levé : une suite peut mocker l'entrée. Fix. Listez dans `modules` de `gwen.config.ts` un module qui implémente l'entrée, ou corrigez son nom.

### VITE:PLUGIN_FILE_NOT_FOUND {#vite-plugin-file-not-found}

Cause. Une déclaration de plugin a un `src` relatif (`./` ou `../`) qui ne désigne aucun fichier. Il est lu depuis la racine du jeu, quel que soit son auteur : un module du jeu, `plugins` ou `logger.providers` de `gwen.config.ts`, ou un module d'un paquet installé. `pluginSrcPlugin` (`packages/vite/src/plugin-src.ts`) laisse Vite résoudre le fichier, avec ses extensions et ses fichiers `index`, et lève cette erreur au build et sur le serveur de dev quand il n'y en a pas. Il arrête aussi le scan des fonctionnalités du build. Le message est `The plugin "<src>", export "<export>", has no file: <path> was tried.`, avec le `src` tel qu'écrit, et la partie `export` seulement quand la déclaration en a un. Un `src` qui est un nom de paquet ou commence par `/` n'est pas vérifié. Fix. Créez le fichier, ou corrigez le chemin : il est lu depuis la racine du jeu. Un module d'un paquet écrit le nom de son paquet, comme `my-kit/plugin`. Un fichier créé pendant que le serveur de dev tourne est trouvé au rechargement de la page.

### VITE:PROJECT_ROOT_MISMATCH {#vite-project-root-mismatch}

Cause. `gwen()` a lu sa liste de plugins Vite dans un dossier, `root` ou le dossier courant, et la racine Vite en est un autre qui a un plugin que Vite exécuterait : de `vite.plugins`, `kit.addVitePlugin` ou `kit.extendViteConfig`, une fois les promesses et les listes imbriquées résolues et `apply` lu. Ce plugin ne s'exécuterait pas : le build ou le serveur de dev s'arrête. Le message est `The Vite plugins were read from <folder>, not from the Vite root <root>: the plugins added in <root> do not run. Write gwen({ root: "<root>" }).` (`packages/vite/src/project-plugins.ts`). `vite preview` écrit seulement un avertissement, comme `gwen()` quand seul l'autre dossier a un plugin que Vite exécute. Fix. Écrivez `gwen({ root: "<root>" })` avec la racine Vite, ou lancez Vite depuis ce dossier.

### VITE:PACKAGE_NOT_COMPILED {#vite-package-not-compiled}

Cause. Niveau warn : le build continue. `vite build` ou le serveur de dev a lu un script d'un paquet installé dans lequel `gwenLibrary()` écrirait encore quelque chose (`packages/vite/src/pipeline/not-compiled.ts#notCompiled`). Le message est `The package "<name>" is not compiled. In your game it can lose a name in messages, the actors an actor needs, and a composable after `await`.` (`packages/vite/src/plugins/not-compiled.ts`). Il est dit une fois par paquet, pour chaque build et chaque démarrage du serveur de dev. Les paquets `@gwenjs/*` et les paquets liés depuis l'extérieur de `node_modules` ne sont pas lus. Fix. L'auteur du paquet le construit avec `gwenLibrary()` (https://gwenjs.github.io/gwen/kit/publish-a-kit). Dans un jeu, mettez le paquet à jour, ou prévenez son auteur.
<!-- errors-table:end VITE -->

## @gwenjs/math

<!-- errors-table:start MATH | node scripts/errors-table.mjs --write -->
### MATH:INVALID_HEX_COLOR {#math-invalid-hex-color}

Cause. `colorFromHex` a reçu une chaîne qui n'est pas `#RGB`, `#RGBA`, `#RRGGBB` ou `#RRGGBBAA`. Fix. Utilisez l'une de ces formes.
<!-- errors-table:end MATH -->

## @gwenjs/physics-core

<!-- errors-table:start PHYSICS | node scripts/errors-table.mjs --write -->
### PHYSICS:INVALID_COLLISION_GROUPS {#physics-invalid-collision-groups}

Cause. `defineCollisions` a reçu une table de plus de 32 groupes, ou une liste qui contient autre chose qu'une clé de la table ou un groupe, depuis du JS simple : le message donne le nombre, ou la valeur et les groupes connus. Ou un collider, `setGroup` ou une requête a rencontré le 33e groupe d'un monde : le message nomme les 32 autres, et l'appel refusé ne prend aucune place. Ou le `groups` d'une requête a reçu autre chose qu'un groupe, depuis du JS simple, un élément non défini d'une liste compris : le message le donne. Ou `linkGroups` a reçu autre chose qu'un groupe, depuis du JS simple : le message le donne, et rien n'est lié. Fix. Gardez au plus 32 groupes par monde, et ne listez que des clés de la table ou des groupes d'une autre. Donnez à une requête les groupes eux-mêmes, et à `linkGroups` deux groupes de `defineCollisions`.

### PHYSICS:LAYER_OPTION_REMOVED {#physics-layer-option-removed}

Cause. Dev seulement, niveau warn, une fois par moteur. Un collider a un `layer` ou un `mask`, laissé par du JS non typé : un collider n'en prend aucun, et ils sont sans effet. Une build de production n'écrit rien. Fix. Retirez `layer` et `mask`, et donnez au collider un `group` de `defineCollisions`.

### PHYSICS:CONTACT_EXPIRED {#physics-contact-expired}

Cause. Dev seulement. Un champ du contact de `onAnyContact` ou de `onContact` a été lu après le retour de son callback. Un seul objet sert à tous les contacts. Une build de production ne vérifie pas. Fix. Copiez dans le callback les champs que vous gardez.

### PHYSICS:MADE_IN_STATE {#physics-made-in-state}

Cause. Un composable de corps ou de collider a été appelé dans le `enter` ou le `exit` d'un état de `useStates()`. Un acteur crée son corps et ses colliders dans sa factory, donc l'appel ne crée rien. Un joint n'est pas refusé. Fix. Appelez-le dans la factory de l'acteur, puis activez-le et désactivez-le dans l'état : `enable()` et `disable()` d'un handle de corps, `enabled` d'un handle de collider (de chacun de ses `colliders` pour un collider composé). Un contrôleur de personnage n'a ni l'un ni l'autre : appelez `move()` seulement dans les états qui en ont besoin.

Exemple. Dans la factory, `const body = useDynamicBody()`, puis `useStates("awake", { awake: {}, asleep: { enter: () => body.disable(), exit: () => body.enable() } })`.
<!-- errors-table:end PHYSICS -->

## @gwenjs/physics2d

<!-- errors-table:start PHYSICS2D | node scripts/errors-table.mjs --write -->
### PHYSICS2D:STALE_ENTITY {#physics2d-stale-entity}

Cause. L'entité n'est plus vivante, ou son id a été recyclé par une entité plus récente. Le garde lève `PhysicsStaleEntityError` de `@gwenjs/physics-core`. Fix. Recréez-la avant l'appel.

### PHYSICS2D:STALE_BODY_HANDLE {#physics2d-stale-body-handle}

Cause. Le code reste dans `Physics2DErrorCodes` (`packages/physics2d/src/errors.generated.ts#STALE_BODY_HANDLE`) et `Physics2DStaleBodyHandleError` reste exporté (`packages/physics2d/src/errors.ts#Physics2DStaleBodyHandleError`). Le plugin ne lève pas cette classe. Un collider sur une entité sans corps rigide lève `PHYSICS2D:BODY_NOT_FOUND` (`packages/physics2d/src/plugin/collider-management.ts#colliderHandle`). Un appel sur une entité qui n'est plus vivante lève `PHYSICS2D:STALE_ENTITY` (`packages/physics2d/src/plugin/entity-owner.ts#guard`). Les exports WASM `physics_add_box_collider` et `physics_add_ball_collider` renvoient encore `PHYSICS2D:STALE_BODY_HANDLE` quand le handle numérique n'est pas enregistré (`crates/gwen-core/src/physics2d/world.rs#add_box_collider`, `crates/gwen-core/src/physics2d/world.rs#add_ball_collider`). `callPhysicsExport` transmet chaque code `PHYSICS2D:` (`packages/physics2d/src/plugin/wasm-surface.ts#PHYSICS2D_SURFACE`, `packages/physics2d/src/plugin/wasm-errors.ts#callPhysicsExport`), donc ce code peut encore atteindre l'appelant. Fix. Ajoutez le corps rigide avant le collider, et passez un handle de corps encore enregistré.

### PHYSICS2D:INVALID_COLLIDER {#physics2d-invalid-collider}

Cause. Un collider de prefab n'a pas le rayon, la taille ou une forme connue, ou une valeur de forme ou de matériau a été refusée. Fix. Passez ces champs, avec des valeurs finies dans les bornes.

### PHYSICS2D:COLLIDER_NOT_FOUND {#physics2d-collider-not-found}

Cause. Le corps du slot n'a aucun collider avec cet id. Fix. Ajoutez-le avant l'appel.

### PHYSICS2D:INVALID_BODY_RECORD {#physics2d-invalid-body-record}

Cause. Un enregistrement d'un tampon de construction de corps a été refusé, et aucun corps du tampon n'a été construit. Le message donne l'index de l'enregistrement et la raison. Fix. Corrigez cet enregistrement, puis reconstruisez le tampon. Pour les points d'un collider : un polygone demande 3 points ou plus, convexe et pas tous alignés, et une polyligne demande 2 points différents.

### PHYSICS2D:WASM_VARIANT_MISMATCH {#physics2d-wasm-variant-mismatch}

Cause. La variante active n'est pas physics2d. Un export absent de la table 2D n'est pas ce code : le setup échoue avec `CORE:WASM_EXPORT_MISSING` et le message `Missing WASM exports:`. Fix. Passez variant physics2d.

### PHYSICS2D:POSITION_COMPONENT_REQUIRED {#physics2d-position-component-required}

Cause. positionComponent est absent. Fix. Passez-le à createPhysicsKinematicSyncSystem.

### PHYSICS2D:NOT_INITIALIZED {#physics2d-not-initialized}

Cause. Un export a tourné avant physics_init. Fix. Installez d'abord le plugin physics2d.

### PHYSICS2D:BODY_NOT_FOUND {#physics2d-body-not-found}

Cause. Aucun corps rigide n'est enregistré pour ce slot. Fix. Ajoutez un corps avant l'appel.

### PHYSICS2D:BODY_NOT_KINEMATIC {#physics2d-body-not-kinematic}

Cause. `setKinematicPosition` ou `setKinematicPositionWithAngle` vise un corps fixe ou dynamique (`packages/physics2d/src/plugin/wasm-errors.ts#notKinematicError`). Seul un corps cinématique peut être visé, donc le corps reste où il est. Le message nomme l'opération, l'entité et le type. `moveKinematicByVelocity` appelle `setKinematicPosition`, donc il lève le même code. `createPhysicsKinematicSyncSystem` ignore ce corps. Fix. Ajoutez le corps en `kinematic`, ou déplacez un corps fixe ou dynamique avec `teleportBody`. Vérifiez d'abord le type avec `getBodyKind`.

### PHYSICS2D:BODY_ALREADY_EXISTS {#physics2d-body-already-exists}

Cause. Ce slot a déjà un corps rigide. Fix. Retirez-le avant d'en ajouter un.

Le même code refuse deux composables de corps dans un même acteur, deux fois le même aussi : le second appel lève. Le message nomme les deux appels dans leur ordre (`packages/physics2d/src/plugin/actor-body.ts#bodiesOf`). Gardez un seul composable de corps.

### PHYSICS2D:BODY_WITHOUT_COLLIDER {#physics2d-body-without-collider}

Cause. Dev seulement, niveau warn, une fois par nom d'acteur et par moteur (`packages/physics2d/src/plugin/actor-body.ts#bodiesOf`). La factory d'un acteur s'est terminée avec un composable de corps et aucun collider. Le corps est construit et bouge, mais rien ne peut le toucher. Une build de production n'écrit rien. Fix. Ajoutez un collider dans la factory de l'acteur. Laissez-le ainsi pour un corps qui ne doit rien toucher. `suspectWarnings: false` ne coupe pas cet avertissement.

### PHYSICS2D:INVALID_BODY_KIND {#physics2d-invalid-body-kind}

Cause. Le type de corps n'est pas 0, 1 ou 2. Fix. Utilisez fixe, dynamique ou cinématique.

### PHYSICS2D:BUFFER_LENGTH_MISMATCH {#physics2d-buffer-length-mismatch}

Cause. Des tranches groupées n'ont pas la même longueur. Fix. Passez des tampons de même taille.

### PHYSICS2D:TILEMAP_CHUNK_ALREADY_LOADED {#physics2d-tilemap-chunk-already-loaded}

Cause. Ce chunk de tilemap est déjà chargé. Fix. Déchargez-le avant de le recharger.

### PHYSICS2D:TILEMAP_CHUNK_NOT_LOADED {#physics2d-tilemap-chunk-not-loaded}

Cause. Ce chunk de tilemap n'est pas chargé. Fix. Chargez-le avant de le décharger.

### PHYSICS2D:INVALID_PATH_REQUEST {#physics2d-invalid-path-request}

Cause. Une coordonnée, une distance ou une taille de cellule de chemin est refusée (`crates/gwen-core/src/physics2d/error.rs#InvalidCellSize` pour la taille de cellule). Une coordonnée n'est pas finie ou dépasse 16777215 cellules, la distance dépasse 255 cellules, ou le `cellSize` de `findPath` n'est pas fini ou pas strictement supérieur à 0. Les bornes se comptent en cellules de `cellSize`, qui vaut `pixelsPerMeter` par défaut. Fix. Envoyez une requête finie et valide et un `cellSize` fini et supérieur à 0. Voir [findPath](/fr/api/physics2d#find-path).

### PHYSICS2D:INVALID_QUERY {#physics2d-invalid-query}

Cause. Une requête a reçu une valeur refusée. `useJoint` le lève aussi, pour un nombre refusé, deux fois le même corps ou un nombre de moteur refusé, et `useCharacterController` pour un mauvais nombre. Fix. Utilisez une valeur finie dans les bornes. Un joint prend deux corps différents.

### PHYSICS2D:INVALID_GRAVITY {#physics2d-invalid-gravity}

Cause. `useGravity` ou son `set` a reçu une gravité qui n'est pas un nombre fini du monde : `NaN`, un infini ou un nombre trop grand pour 32 bits. Le message nomme l'axe et la valeur (`packages/physics2d/src/composables/use-gravity.ts#useGravity`). Rien ne change. Fix. Passez un nombre fini sur chaque axe, ou omettez l'axe pour prendre celui de la configuration.

### PHYSICS2D:INVALID_STEP_DELTA {#physics2d-invalid-step-delta}

Cause. Un delta de pas n'est pas fini ou sort de 0 à 1. Fix. Restez dans cet intervalle.

### PHYSICS2D:VITE_PIPELINE_MISSING {#physics2d-vite-pipeline-missing}

Cause. La config Vite n'a pas gwen:transform-pipeline. Fix. Ajoutez gwen() de @gwenjs/vite à la config Vite.

### PHYSICS2D:INVALID_LENGTH_UNIT {#physics2d-invalid-length-unit}

Cause. `pixelsPerMeter` passe le contrôle TypeScript (un nombre fini au-dessus de 0) mais le monde le refuse en `f32`, par exemple `1e39`, qui se lit `inf`. `physics_init` lève `physics2d length unit is inf; it must be finite and greater than 0` (`crates/gwen-core/src/physics2d/error.rs#InvalidLengthUnit`) et `engine.use` rejette (`packages/physics2d/src/plugin/index.ts#initPhysicsWorld`). Fix. Utilisez un `pixelsPerMeter` fini et supérieur à 0 en `f32`.

### PHYSICS2D:INVALID_OPTION {#physics2d-invalid-option}

Cause. `createPhysicsKinematicSyncSystem` a reçu `pixelsPerMeter`, une option qui n'existe plus (`packages/physics2d/src/systems.ts#createPhysicsKinematicSyncSystem`). Fix. Retirez-la de l'appel et réglez `pixelsPerMeter` sur `Physics2DPlugin`.

### PHYSICS2D:INVALID_POSITION {#physics2d-invalid-position}

Cause. `teleportBody(entityId, x, y)`, ou le `teleport(x, y)` d'un handle de corps (il appelle `teleportBody`), a reçu un `x` ou un `y` qui n'est pas fini ou dont la valeur absolue dépasse 1e7 unités monde. Le monde le refuse avant de chercher le corps et le laisse où il est : `physics_teleport_body` lève `physics2d teleport field x is NaN; it must be finite and within ±MAX_WORLD_EXTENT` (`crates/gwen-core/src/physics2d/error.rs#InvalidPosition`), et `callPhysicsExport` le transmet (`packages/physics2d/src/plugin/wasm-errors.ts#callPhysicsExport`). `1e7` et `-1e7` sont acceptés. Le plugin vérifie d'abord l'entité et son corps, donc `PHYSICS2D:STALE_ENTITY` ou `PHYSICS2D:BODY_NOT_FOUND` passe avant ce code. Fix. Passez une position finie dans ±1e7 unités monde.

### PHYSICS2D:SUSPECT_COLLIDER_SIZE {#physics2d-suspect-collider-size}

Cause. Dev seulement, niveau warn, une fois par moteur (`packages/physics2d/src/plugin/collider-management.ts#warnSuspectCollider`). La plus petite dimension d'un collider (le plus petit côté d'une boîte, ou le diamètre d'une balle) est sous `0.04 * pixelsPerMeter` ou au-dessus de `200 * pixelsPerMeter` unités monde. Sous la borne basse, la taille a sans doute été écrite en mètres. Au-dessus de la borne haute, le collider est grand dans toutes ses dimensions pour ce `pixelsPerMeter`. Fix. Les tailles sont des unités monde. Sous la borne, multipliez par `pixelsPerMeter`, ou réglez `pixelsPerMeter: 1`. Au-dessus, augmentez `pixelsPerMeter` ou réduisez le collider. `suspectWarnings: false` le coupe pour ce monde.

### PHYSICS2D:SUSPECT_GRAVITY {#physics2d-suspect-gravity}

Cause. Dev seulement, niveau warn, une fois par moteur (`packages/physics2d/src/plugin/index.ts#warnSuspectGravity`). La norme de la gravité n'est pas 0 et reste sous `2 * pixelsPerMeter` unités monde par seconde carrée. La valeur a sans doute été écrite en m/s². Fix. Laissez `gravity` non défini pour avoir `9.81 * pixelsPerMeter`, ou multipliez par `pixelsPerMeter`. `suspectWarnings: false` le coupe pour ce monde.

### PHYSICS2D:TRANSFORM_OWNED_BY_BODY {#physics2d-transform-owned-by-body}

Cause. Dev seulement, niveau warn, une fois par corps (`packages/physics2d/src/plugin/index.ts#warnTransformOwned`). La position ou la rotation du transform d'une entité a été écrite (`setPosition`, `translate`, `teleport`, `rotateTo` ou `rotate` de `useTransform()`) après le démarrage de son corps, et le corps possède cette pose. Un corps `dynamic` ou `kinematic` écrase l'écriture au pas suivant. Un corps `fixed` ne suit pas l'écriture : le nœud la garde et le corps reste où il était, donc les deux divergent. Seul le nœud de l'entité qui porte le corps est vérifié, pas ses ancêtres. Une écriture avant le premier pas est la pose de départ du corps et n'est pas signalée. Fix. Déplacez le corps : `teleport(x, y)` sur son handle (`teleportBody(entityId, x, y)` sur le service) le déplace tout de suite, et `moveTo(x, y)` vise un corps `kinematic` pour le pas suivant. `suspectWarnings: false` le coupe pour ce monde.

### PHYSICS2D:TILEMAP_KEY_SHARED {#physics2d-tilemap-key-shared}

Cause. Dev seulement, niveau warn, une fois par monde (`packages/physics2d/src/plugin/index.ts#warnSharedKey`). `loadTilemapPhysicsChunk` a reçu une `key` déjà chargée, à un autre `x` ou `y`. Un chunk n'est connu que par sa `key`, et deux maps sans `name` partagent leurs clés. Avec le même `checksum`, le premier chunk reste et le nouveau n'est pas chargé. Avec un autre `checksum`, le nouveau chunk remplace le premier. Deux telles maps au même endroit ne donnent aucun avertissement : c'est le même appel qu'un remplacement. Fix. Donnez un `name` à chaque map dans `buildTilemapPhysicsChunks`. Un jeu qui déplace un chunk exprès règle `suspectWarnings: false`, qui le coupe pour ce monde.

### PHYSICS2D:COLLISION_EVENTS_DROPPED {#physics2d-collision-events-dropped}

Cause. Dev seulement, niveau warn, une fois par moteur (`packages/physics2d/src/plugin/collision-events.ts#warnDroppedEvents`). Un pas a produit plus d'événements de collision que le monde n'en garde, soit 1024 (`crates/gwen-core/src/physics2d/events.rs#MAX_COLLISION_EVENTS`). Un événement est une paire qui commence ou cesse de se toucher. Les événements au-delà de la limite sont perdus : aucun callback ni hook ne les reçoit. `droppedNonCritical` de `getCollisionEventsBatch()` les compte, en dev comme en prod. Une build de production n'écrit rien. Fix. Restez sous 1024 événements par pas : étalez les apparitions, les déplacements et les suppressions sur plusieurs pas, ou utilisez les groupes de collision pour que moins de corps puissent se toucher. `suspectWarnings: false` ne coupe pas cet avertissement.
<!-- errors-table:end PHYSICS2D -->

## @gwenjs/physics3d

<!-- errors-table:start PHYSICS3D | node scripts/errors-table.mjs --write -->
### PHYSICS3D:BVH_WORKER_TIMEOUT {#physics3d-bvh-worker-timeout}

Cause. Le worker BVH n'a pas répondu à temps. Fix. Réessayez ou réduisez le mesh.

### PHYSICS3D:BVH_CALLBACK_HANG {#physics3d-bvh-callback-hang}

Cause. Le code est déclaré et ce paquet ne le lance pas. Fix. Un worker en retard est BVH_WORKER_TIMEOUT.

### PHYSICS3D:MESH_FALLBACK {#physics3d-mesh-fallback}

Cause. L'avertissement est journalisé sans ce code : un mesh local devient une boîte. Fix. Utilisez un build WASM.

### PHYSICS3D:CONVEX_FALLBACK {#physics3d-convex-fallback}

Cause. L'avertissement est journalisé sans ce code : une coque convexe locale devient une boîte. Fix. Utilisez WASM.

### PHYSICS3D:STALE_ENTITY {#physics3d-stale-entity}

Cause. L'entité n'est plus vivante, ou son id a été recyclé par une entité plus récente. Le garde lève `PhysicsStaleEntityError` de `@gwenjs/physics-core`. Fix. Recréez-la avant l'appel.

### PHYSICS3D:UNKNOWN_MATERIAL {#physics3d-unknown-material}

Cause. Ce nom de matériau n'est pas `default`, `ice`, `rubber` ou `metal`. Fix. Utilisez l'un de ces noms. Résolu sur le backend WASM seulement.

### PHYSICS3D:INVALID_COMPOUND {#physics3d-invalid-compound}

Cause. Les ids de formes diffèrent, une forme n'a pas été insérée, la longueur du tampon Rust n'est pas un multiple de 12, ou une partie a un type de forme inconnu. Fix. Alignez les longueurs.

### PHYSICS3D:BVH_LOAD_FAILED {#physics3d-bvh-load-failed}

Cause. Le fetch BVH a répondu avec un statut HTTP d'erreur, le worker a signalé une erreur ou un résultat vide, ou un tampon de mesh est en mémoire partagée, qui ne peut pas être transféré au worker. Rust refuse aussi un tampon trop court, une magie autre que GBVH, une autre version de Rapier, ou une charge qui n'est pas un mesh valide. Un pont sans l'export `physics3d_load_bvh_collider` rejette le `ready` du collider avec un `TypeError` qui nomme l'export, pas avec ce code. Fix. Vérifiez l'URL, le worker et le WASM.

### PHYSICS3D:NOT_INITIALIZED {#physics3d-not-initialized}

Cause. step() a tourné avant l'initialisation, ou bulkSpawnStaticBoxes() ou le move() d'un handle de character controller a tourné alors que le plugin n'a plus de moteur (après le teardown). Fix. Appelez setup avant step, et n'utilisez pas un service ou un handle conservé après le teardown.

### PHYSICS3D:WASM_VARIANT_MISMATCH {#physics3d-wasm-variant-mismatch}

Cause. La variante active n'est pas physics3d, ou init manque. Un export absent d'un pont en mode wasm n'est pas ce code : le setup échoue avec `CORE:WASM_EXPORT_MISSING` et le message `Missing WASM exports:`. Fix. Passez variant physics3d et livrez un build WASM qui exporte chaque fonction physics3d.

### PHYSICS3D:INVALID_MESH_BUFFER {#physics3d-invalid-mesh-buffer}

Cause. Une longueur de positions ou d'indices n'est pas un multiple de 3. Fix. Passez des triplets.

### PHYSICS3D:NO_RIGID_BODY {#physics3d-no-rigid-body}

Cause. Aucun appel ne le lève : `useCompoundCollider` va sur le corps de l'acteur dans n'importe quel ordre. Fix. Rien à corriger : le service `addCompoundCollider` renvoie `null` sans corps.

### PHYSICS3D:MESH_REBUILD_FAILED {#physics3d-mesh-rebuild-failed}

Cause. La reconstruction du collider mesh a échoué. Fix. Vérifiez sommets, indices et corps.

### PHYSICS3D:BODY_NOT_FOUND {#physics3d-body-not-found}

Cause. Un export WASM n'a pas trouvé de corps pour ce slot. Fix. Ajoutez le corps d'abord.

### PHYSICS3D:BODY_NOT_KINEMATIC {#physics3d-body-not-kinematic}

Cause. `setKinematicPosition` vise un corps fixe ou dynamique (`packages/physics3d/src/plugin/entity-owner.ts#Physics3DBodyNotKinematicError`). Seul un corps cinématique peut être visé, donc le corps reste où il est. Le message nomme l'opération, l'entité et le type. `moveKinematicByVelocity` appelle `setKinematicPosition`, donc il lève le même code. `createPhysicsKinematicSyncSystem` ignore ce corps. `useKinematicBody` appelle `setKinematicPosition` depuis son intégration par frame (`packages/physics3d/src/composables/use-kinematic-body.ts:61-90`) et depuis `moveTo` (`packages/physics3d/src/composables/use-kinematic-body.ts:107-109`), donc les deux lèvent le même code après `setBodyKind`. Fix. Créez le corps en `kinematic`, ou changez-le avec `setBodyKind`. Vérifiez d'abord le type avec `getBodyKind`. Appelez `disable` sur la poignée pour arrêter l'appel par frame (`packages/physics3d/src/composables/use-kinematic-body.ts:131-135`). `setVelocity(0, 0, 0)` ne l'arrête pas (`packages/physics3d/src/composables/use-kinematic-body.ts:112-116`).

### PHYSICS3D:BODY_ALREADY_EXISTS {#physics3d-body-already-exists}

Cause. Ce slot a déjà un corps rigide. Fix. Retirez-le avant d'en ajouter un.

### PHYSICS3D:BODY_WITHOUT_COLLIDER {#physics3d-body-without-collider}

Cause. Dev seulement, niveau warn, une fois par nom d'acteur et par moteur (`packages/physics3d/src/plugin/actor-body.ts#bodiesOf`). La factory d'un acteur s'est terminée avec un composable de corps et aucun collider. Le corps est construit et bouge, mais rien ne peut le toucher. Une build de production n'écrit rien. Fix. Ajoutez un collider dans la factory de l'acteur. Laissez-le ainsi pour un corps qui ne doit rien toucher.

### PHYSICS3D:DENSITY_IGNORED {#physics3d-density-ignored}

Cause. Dev seulement, niveau warn, une fois par moteur et par genre de forme (`packages/physics3d/src/plugin/density-warning.ts#warnIgnoredDensity`). Un collider a reçu une `density` sans effet : un solide d'un acteur, un solide boîte, sphère, capsule ou partie de compound du service, ou un mesh ou un heightfield, solide ou zone. Une zone d'une autre forme, la densité d'un preset `material` et un solide convexe sur un corps de `physics.createBody` n'écrivent rien. Une exception à « sans effet » : un solide convexe ajouté par `physics.addCollider` à un acteur cinématique ou statique pèse sa `density` dès que le corps devient dynamique. Une build de production n'écrit rien. Fix. Pour le poids, donnez `mass` au corps. Pour une zone qui compte, mettez `sensor: true` sur une forme boîte, sphère, capsule, convexe ou compound. Sinon retirez `density`.

### PHYSICS3D:INVALID_BODY_KIND {#physics3d-invalid-body-kind}

Cause. Le type de corps n'est pas 0, 1 ou 2. Fix. Utilisez fixe, dynamique ou cinématique.

### PHYSICS3D:INVALID_BODY_RECORD {#physics3d-invalid-body-record}

Cause. Un enregistrement d'un tampon de construction de corps a été refusé. Le message donne l'indice de l'enregistrement de corps et la raison. Fix. Corrigez cet enregistrement, puis vérifiez le tampon à nouveau.

### PHYSICS3D:BUFFER_LENGTH_MISMATCH {#physics3d-buffer-length-mismatch}

Cause. Des tranches d'un appel groupé n'ont pas la même longueur. Fix. Passez des tampons égaux.

### PHYSICS3D:COLLIDER_NOT_FOUND {#physics3d-collider-not-found}

Cause. Aucun collider n'est enregistré pour ce slot et cet id. Fix. Ajoutez-le avant l'appel.

### PHYSICS3D:COLLIDER_ALREADY_EXISTS {#physics3d-collider-already-exists}

Cause. Cet id de collider est déjà enregistré sur le slot. Fix. Choisissez un nouvel id.

### PHYSICS3D:INVALID_SHAPE {#physics3d-invalid-shape}

Cause. Les données de forme ne peuvent pas bâtir un collider, ou un chemin `.glb` est arrivé à `useMeshCollider` ou `preloadMeshCollider` sans être pré-calculé. Fix. Vérifiez heightfield, mesh ou points. Pour un chemin `.glb`, mettez `vite.bvhPrebake` à `true` et passez un chemin littéral relatif (`./` ou `../`), ou, pour `preloadMeshCollider`, l'url d'un `.bin` pré-calculé que vous servez.

### PHYSICS3D:JOINT_NOT_FOUND {#physics3d-joint-not-found}

Cause. Aucune jointure n'est enregistrée pour cet id. Fix. Créez la jointure avant de l'utiliser.

### PHYSICS3D:CHARACTER_CONTROLLER_NOT_FOUND {#physics3d-character-controller-not-found}

Cause. Aucun contrôleur de personnage n'est enregistré pour ce slot. Fix. Ajoutez-en un d'abord.

### PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED {#physics3d-character-controller-limit-reached}

Cause. Le pool de contrôleurs de personnage est plein. Fix. Retirez-en un ou levez la limite.

### PHYSICS3D:NAVGRID_NOT_INITIALIZED {#physics3d-navgrid-not-initialized}

Cause. Une requête de chemin a tourné avant l'envoi de la grille. Fix. Envoyez la grille d'abord.

### PHYSICS3D:INVALID_NAVGRID {#physics3d-invalid-navgrid}

Cause. Les dimensions de grille sont nulles, débordent ou passent la limite. Fix. Réduisez la grille.

### PHYSICS3D:INVALID_PATH_REQUEST {#physics3d-invalid-path-request}

Cause. Une coordonnée de chemin n'est pas finie ou dépasse la cellule, ou la taille de cellule ou l'origine place un point de passage au-delà de f32. Fix. Utilisez une cellule valide, ou une taille de cellule ou une origine plus petite.

### PHYSICS3D:INVALID_COLLIDER {#physics3d-invalid-collider}

Cause. Une taille, un rayon, un nombre de matériau, un genre de forme ou une largeur de peau a été refusé. Fix. Passez une valeur finie acceptée.

### PHYSICS3D:INVALID_JOINT {#physics3d-invalid-joint}

Cause. Une ancre, un axe, un ressort, un moteur ou une limite n'est pas fini. Fix. Passez des nombres finis.

### PHYSICS3D:INVALID_QUERY {#physics3d-invalid-query}

Cause. Une coordonnée, une direction ou une distance a été refusée. Fix. Passez des valeurs finies.

### PHYSICS3D:INVALID_STEP_DELTA {#physics3d-invalid-step-delta}

Cause. Un delta de pas n'est pas fini ou sort de 0 à 1. Fix. Restez dans cet intervalle.

### PHYSICS3D:VITE_PIPELINE_MISSING {#physics3d-vite-pipeline-missing}

Cause. La config Vite n'a pas gwen:transform-pipeline. Fix. Ajoutez gwen() de @gwenjs/vite à la config Vite.

### PHYSICS3D:BVH_PREBAKE_FAILED {#physics3d-bvh-prebake-failed}

Cause. `physics3d:bvh-prebake` lève ce code quand un `.glb` relatif passé à `useMeshCollider` ou `preloadMeshCollider` n'est pas sur le disque (`packages/physics3d/src/transforms/bvh-prebake.ts#createBvhPrebakeTransform`), ou quand la lecture ou le calcul lève (`packages/physics3d/src/transforms/bvh-prebake.ts#failBake`). Un fichier absent nomme le chemin absolu. Un calcul qui lève nomme le chemin relatif et garde l'erreur d'origine dans `cause`. Il lève aussi ce code quand l'outil de calcul ne peut pas démarrer : le message le dit et `cause` garde l'erreur de chargement. La ligne `Fix:` n'est présente que si `NODE_ENV` n'est pas `production`. Fix. Vérifiez le chemin par rapport au fichier qui importe. Exportez le maillage en triangles. Si l'outil de calcul ne peut pas démarrer, réinstallez @gwenjs/physics3d.

### PHYSICS3D:COLLISION_EVENTS_DROPPED {#physics3d-collision-events-dropped}

Cause. Dev seulement, niveau warn, une fois par moteur (`packages/physics3d/src/plugin/collision-events.ts#warnDroppedEvents`). Un pas a produit plus d'événements de collision que le monde n'en garde, soit 1024 (`crates/gwen-core/src/physics3d/events.rs#MAX_COLLISION_EVENTS_3D`). Un événement est une paire qui commence ou cesse de se toucher. Les événements au-delà de la limite sont perdus : aucun hook, callback de contact ou callback de capteur ne les reçoit. L'état de capteur lu par `getSensorState` manque aussi un événement perdu : Rust le remplit à partir des événements gardés (`crates/gwen-core/src/physics3d/world/step.rs#update_sensor_states_from_events`). Une build de production n'écrit rien. Fix. Restez sous 1024 événements par pas : étalez les apparitions, les déplacements et les suppressions sur plusieurs pas, ou utilisez les groupes de collision pour que moins de corps puissent se toucher.
<!-- errors-table:end PHYSICS3D -->

## @gwenjs/renderer-core

<!-- errors-table:start RENDERER | node scripts/errors-table.mjs --write -->
### RENDERER:ALREADY_REGISTERED {#renderer-already-registered}

Cause. Un nom de renderer est déjà enregistré. Fix. Retirez l'entrée de module en double dans `gwen.config.ts`.

### RENDERER:CONTRACT_VERSION {#renderer-contract-version}

Cause. `contractVersion` ne correspond pas à `RENDERER_CONTRACT_VERSION`. Fix. Mettez à jour le plugin renderer ou `@gwenjs/renderer-core` pour que les versions concordent.

### RENDERER:UNKNOWN_LAYER {#renderer-unknown-layer}

Cause. Un nom de calque n'est pas déclaré sur le renderer. Fix. Déclarez ce calque dans la config du renderer.

### RENDERER:LAYER_ORDER_CONFLICT {#renderer-layer-order-conflict}

Cause. Un calque surface partage son `order` avec un autre calque. Fix. Donnez au HUD un `order` strictement plus grand.

### RENDERER:MISSING_LAYER {#renderer-missing-layer}

Cause. Un renderer ne déclare aucun calque. Fix. Ajoutez au moins un calque.

### RENDERER:SURFACE_INVALID {#renderer-surface-invalid}

Cause. Un renderer surface ne déclare pas exactement un calque monde. Fix. Utilisez un calque avec `coordinate: "world"`.

### RENDERER:UNAVAILABLE_CAMERA {#renderer-unavailable-camera}

Cause. Aucune caméra active n'a été trouvée pour le viewport. Fix. Ajoutez un `Camera` avec `active: true` et enregistrez `CameraSystem`.

### RENDERER:SCREEN_TO_WORLD_PERSPECTIVE {#renderer-screen-to-world-perspective}

Cause. `screenToWorld` a été appelé avec une caméra perspective. Fix. Utilisez `screenToRay()`.

### RENDERER:MOUNT_FAILED {#renderer-mount-failed}

Cause. Le `mount()` d'un renderer a levé une erreur. L'hôte de rendu l'a signalée sur `engine.errors`, a désenregistré ce renderer et a monté les autres. Un `GwenError` levé garde son propre code. Fix. Lisez le `error` de l'événement et corrigez le `mount()` de ce renderer, par exemple un contexte WebGL manquant.

### RENDERER:ROOT_NO_SIZE {#renderer-root-no-size}

Cause. Développement seulement, un avertissement dans la console par élément. L'élément dans lequel les renderers se montent contient des calques et a une largeur ou une hauteur de 0 : ils ne dessinent rien. Jamais levé. Fix. Ajoutez le CSS donné par le message. Pour `body` : `html, body { height: 100%; margin: 0 }`. Pour votre propre élément : `height: 100dvh`, qui marche quand son parent n'a pas de hauteur.

### RENDERER:CONFORMANCE_FAILED {#renderer-conformance-failed}

Cause. Un service renderer a échoué à `runConformanceTests`, `runSurfaceConformance` ou `runSurfacePluginConformance`. Fix. Mettez le plugin renderer au contrat `RendererService`.

### RENDERER:IMAGE_LOAD_FAILED {#renderer-image-load-failed}

Cause. `pictureOf` n'a pas pu charger une image : une mauvaise url, un fichier qui n'est pas une image, ou un serveur d'une autre origine qui n'autorise pas le jeu. Ou il a refusé un SVG sans taille qui ne peut pas être lu ou réparé, ou une image dont la taille est 0. Fix. Vérifiez l'url du message. Un serveur d'une autre origine doit envoyer `Access-Control-Allow-Origin`. Pour un SVG, écrivez `width` et `height` dans sa racine ; sinon autorisez le fichier dans `connect-src` et `data:` dans `img-src` de votre CSP.

### RENDERER:COLOR_INVALID {#renderer-color-invalid}

Cause. `checkHexColor` a reçu un texte qui n'est pas une couleur hexadécimale. Levé en développement seulement. Fix. Écrivez `#rgb` ou `#rrggbb`.

### RENDERER:TILES_INVALID {#renderer-tiles-invalid}

Cause. `getTileGridFault` a trouvé une faute dans une carte de tuiles, ou dans la taille de son image : en développement seulement. Ou une carte a trop de tuiles pour la carte graphique : un renderer qui a cette limite (three.js) le dit, en production aussi, et rien de cette carte n'est dessiné. Fix. Corrigez la carte ou l'image : le message nomme la première faute et sa place, le hint donne la correction. Découpez une carte trop grande en plusieurs cartes.

### RENDERER:CANVAS_UNAVAILABLE {#renderer-canvas-unavailable}

Cause. Le navigateur n'a donné aucun canvas 2D pour dessiner un décor. Fix. Utilisez moins de canvas ou des canvas plus petits, un sol plus petit, ou pas de `repeat: "both"`.

### RENDERER:SCREEN_RESIZE_OBSERVER_NOT_AVAILABLE {#renderer-screen-resize-observer-not-available}

Cause. `ResizeObserver` est absent et aucun `sizeProvider` n'est défini. Fix. Fournissez `screenSizeProvider` depuis un plugin runtime.

### RENDERER:SCREEN_VIEWPORT_NOT_FOUND {#renderer-screen-viewport-not-found}

Cause. L'id de viewport n'est pas enregistré. Fix. Déclarez-le sous `viewports` dans `gwen.config.ts`.
<!-- errors-table:end RENDERER -->

## @gwenjs/camera-core

<!-- errors-table:start CAMERA | node scripts/errors-table.mjs --write -->
### CAMERA:VIEWPORT_NOT_FOUND {#camera-viewport-not-found}

Cause. L'id de viewport n'est pas enregistré. Fix. Déclarez-le dans les viewports de `defineConfig`, ou appelez `useViewportManager().set()`.

Déclaré pour les consommateurs de camera. camera-core ne le lève jamais (`packages/camera-core/src/errors.ts`).

### CAMERA:EMPTY_PATH {#camera-empty-path}

Cause. `playPath()` a été appelé sans waypoint. Fix. Passez un tableau de waypoints non vide.

### CAMERA:FOLLOW_TARGET_DEAD {#camera-follow-target-dead}

Cause. `setCameraFollow` a reçu une cible détruite ou dont le slot a été réutilisé. Rien n'est écrit. Fix. Suivez une entité vivante, et appelez `clearCameraFollow` ou écoutez `camera:follow-lost` quand la cible peut être détruite.

### CAMERA:FOLLOW_TARGET_DORMANT {#camera-follow-target-dormant}

Cause. `setCameraFollow` a reçu un acteur de pool que son pool a libéré, et qui a le transform que lit la caméra. Une cible libérée sans ce transform reçoit d'abord `CAMERA:FOLLOW_TARGET_NO_TRANSFORM`. Le pool libère en fin de frame : un suivi demandé dans la frame du `release()` est accepté, et la frame suivante émet `camera:follow-lost` avec la raison `dormant`. Rien n'est écrit. Fix. Reprenez l'acteur du pool avant de le suivre, ou écoutez `camera:follow-lost`.

### CAMERA:FOLLOW_TARGET_NO_TRANSFORM {#camera-follow-target-no-transform}

Cause. La cible est vivante mais n'a pas le transform que lit la caméra (2D pour une caméra orthographique, 3D pour une caméra perspective, ou l'option `source`). `setCameraFollow` le lève. Pour un suivi ajouté à la main, ou une cible qui a perdu son transform plus tard, `CameraSystem` l'écrit une fois dans le log et émet `camera:follow-lost` avec la raison `no-transform`. Un composant `Camera` sur la cible n'est jamais lu. Fix. Appelez `useTransform()` ou `useTransform3D()` dans l'acteur cible, ou donnez-lui un corps physique.

### CAMERA:INVALID_FOLLOW_OPTIONS {#camera-invalid-follow-options}

Cause. Une option de `setCameraFollow` est hors plage : `lerp` n'est pas un nombre de 0 à 1, un axe de `offset` n'est pas fini, `source` n'est ni `"2d"` ni `"3d"`, ou `offsetSpace` n'est ni `"world"` ni `"heading"`. Rien n'est écrit. Fix. Passez `lerp` comme la part de la distance couverte par 1/60 s, des offsets finis en unités monde, `source` comme `"2d"` ou `"3d"`, et `offsetSpace` comme `"world"` ou `"heading"`.

### CAMERA:INVALID_SHAKE_OPTIONS {#camera-invalid-shake-options}

Cause. Un argument de `addCameraShake` (ou de `useCamera().shake`) est hors plage : `intensity` ou `maxOffset` est négatif ou non fini, `decay` vaut 0 ou moins, ou `maxAngle` sort de 0 à PI. Rien n'est enregistré. Fix. Passez des pixels (orthographique) ou des unités monde (perspective) pour `maxOffset`, et des radians pour `maxAngle` : `10` est un angle en degrés.

### CAMERA:INVALID_CLOCK {#camera-invalid-clock}

Cause. Une option ou un argument `clock` n'est pas `"sim"` ni `"real"` : `useCamera`, `addCameraShake` (l'option `clock`) ou `setCameraClock`. Levé en build dev seulement, avant toute écriture. Un build de production ne lève jamais et lit `"sim"`. Fix. Passez `"sim"` (s'arrête avec le jeu) ou `"real"` (ne s'arrête jamais), ou retirez `clock`.

### CAMERA:FEATURE_DISABLED {#camera-feature-disabled}

Cause. `clock: "real"` est utilisé alors que la fonction de build `cameraRealClock` est coupée. Levé en build dev seulement, par `useCamera`, `addCameraShake` et `setCameraClock`. Un build de production ne lève jamais et lit `"sim"`. Fix. Mettez `features.cameraRealClock = true` dans gwen.config.ts, ou retirez `clock: "real"`.

### CAMERA:NOT_A_CAMERA {#camera-not-a-camera}

Cause. Un verbe caméra (`addCameraShake`, `clearCameraShake`, `setCameraFollow`, `clearCameraFollow`) a reçu un id détruit ou sans composant `Camera`. Rien n'est écrit. Fix. Ajoutez le composant `Camera` à l'entité, ou passez l'id d'une caméra vivante.

### CAMERA:NO_ACTIVE_CAMERA {#camera-no-active-camera}

Avertissement seulement, en build dev, par `engine.logger.warn`. Un viewport qui avait une caméra active l'a perdue, et le viewport existe encore. Journalisé une fois par viewport et par moteur, avec un `camera:deactivate`. Jamais levé. Appelez `use2DCamera()` ou `use3DCamera()` dans la scène, ou ignorez-le pour une scène sans monde (un menu).

### CAMERA:BOUNDS_NO_VIEW_SIZE {#camera-bounds-no-view-size}

Avertissement seulement, en build dev, par `engine.logger.warn`. Les limites d'une caméra orthographique demandent sa vue (un côté fini en x ou y, sans `holds: "center"`) et la taille de la vue n'est pas connue : pas de `screenService`, un viewport non enregistré, ou une taille de 0. Le centre de la caméra est limité à la place. Journalisé une fois par moteur. Jamais levé. Installez `ScreenPlugin`, enregistrez le viewport et donnez une taille à son conteneur, ou passez `holds: "center"` à `setBounds`.

### CAMERA:PERSPECTIVE_FALLBACK {#camera-perspective-fallback}

Avertissement seulement. Déclaré sur `CameraErrorCodes` et jamais levé (`packages/camera-core/src/errors.ts`).

### CAMERA:PRIORITY_CONFLICT {#camera-priority-conflict}

Avertissement seulement. Déclaré sur `CameraErrorCodes` et jamais levé (`packages/camera-core/src/errors.ts`).
<!-- errors-table:end CAMERA -->

## @gwenjs/plugin-conformance

<!-- errors-table:start CONFORMANCE | node scripts/errors-table.mjs --write -->
### CONFORMANCE:ATTW {#conformance-attw}

Cause. `attw --pack --profile esm-only` signale un problème sur l'archive que `npm pack` fait du paquet. Un constat par type de problème et par point d'entrée, avec les résolutions en échec, par exemple `UntypedResolution at "./module" (node16-esm, bundler)`. Un problème qui nomme un fichier et aucun point d'entrée donne un constat par type de problème et par fichier, par exemple `FalseCJS in "dist/index.d.cts"`. Le profil ignore `node10` et `node16-cjs`. L'archive est faite avec `npm pack --ignore-scripts` : les scripts de cycle de vie ne s'exécutent pas, à la différence de `attw --pack`. Le `.attw.json` du paquet est ignoré : attw s'exécute hors du paquet, un paquet ne peut donc pas exclure ses propres points d'entrée. Il est aussi signalé quand `npm pack` échoue (`npm` doit être dans le `PATH`), quand la sortie d'attw est illisible, ou quand le paquet ne livre aucun type. La vérification ne s'exécute que si `exports` n'a aucun constat. Fix. Suivez le lien de l'indice, et faites que `exports` et les fichiers `.d.ts` résolvent leurs types pour chaque point d'entrée.

### CONFORMANCE:AUGMENT_TARGET {#conformance-augment-target}

Cause. Un bloc `declare module` nomme un paquet du framework autre que `@gwenjs/schema` (par exemple `@gwenjs/core` ou `@gwenjs/kit`), ou un bloc `declare module "@gwenjs/schema"` ajoute à `GwenProvides` une clé que le framework déclare déjà (le message nomme la clé et le paquet qui la déclare). Le nom du paquet lui-même et ses sous-chemins ne sont pas signalés. Chaque fichier script de `src`, chaque fichier de déclaration (`.d.ts`, `.d.mts`, `.d.cts`) sous `src` ou sous un dossier `tests`, `test` ou `__tests__`, et chaque fichier de test est lu, avec l'API TypeScript : un `declare module` dans un commentaire n'est pas lu. `dist` n'est pas lu. La liste des clés est générée depuis les sources du framework, comme `FRAMEWORK_ENTRIES`. Pour un paquet communautaire, le même code est aussi signalé quand un bloc `declare module "@gwenjs/schema"` ajoute une clé de `GwenProvides`, `GwenRuntimeHooks` ou `GwenPluginRegistry` que la déclaration `./extension` d'une base installée déclare déjà. La déclaration `./extension` de la base est lue comme de la syntaxe, et les fichiers de déclaration qu'elle référence dans le répertoire de la base sont suivis. Le message nomme l'interface, la clé et la base. Un constat par clé. Quand une clé de `GwenProvides` est aussi une clé du framework, c'est le message du framework qui est signalé. Un paquet officiel n'est pas comparé à ses bases. Une clé que la base ne déclare pas n'est pas signalée. Une base qui ne peut pas être résolue, ou dont le `package.json` ne peut pas être analysé, n'ajoute aucune clé. Fix. Augmentez plutôt `@gwenjs/schema` (`GwenProvides`, `GwenRuntimeHooks`), et choisissez une clé de service qui vous est propre, par exemple `"<plugin>:<service>"`. Une clé qu'une base installée déclare déjà exige une clé qui vous est propre : un service `"<plugin>:<service>"`, un hook `"<plugin>:<event>"`, ou une clé de registre.

### CONFORMANCE:BASE_NOT_EXTENSIBLE {#conformance-base-not-extensible}

Cause. Un nom de paquet retenu de `gwen.extends` (un nom de paquet valide, unique, et autre que celui de ce paquet, nom de paquet du framework compris) ne peut pas être résolu depuis `node_modules` (la racine du paquet et ses ancêtres), son `package.json` installé ne peut pas être analysé, `exports` n'a pas d'entrée `"./extension"`, ou il n'a pas de `gwen.hookNamespace`. Une chaîne et un objet de conditions comptent tous deux comme une entrée `"./extension"`. Un constat par base et par problème, sur la ligne de cet élément dans `package.json`. Une base qui ne peut pas être résolue ou analysée produit ce seul constat et n'est pas vérifiée plus loin. La vérification s'exécute pour les deux profils. Fix. Installez la base, donnez-lui un `package.json` qui s'analyse, exportez `"./extension"` comme une chaîne ou un objet de conditions, et réglez `gwen.hookNamespace`.

### CONFORMANCE:DEV_PIN {#conformance-dev-pin}

Cause. Un paquet du framework (une clé de `FRAMEWORK_RANGES`) est listé dans `devDependencies` avec un spécificateur qui n'est pas une version exacte. Une version exacte est `majeur.mineur.correctif`, avec une pré-version et un build facultatifs, par exemple `1.0.0-integration.20261123120000.gabc1234`. Une plage (`^`, `~`, `*`, `latest`, `>=`, `1.x`), un spécificateur `workspace:`, un spécificateur `file:` ou un alias `npm:` n'est pas exact. Une dépendance de développement absente n'est pas un constat. Un constat par paquet, sur la ligne de la clé dans `package.json`. La vérification s'exécute pour le profil `plugin` seulement. Fix. Épinglez le paquet dans `devDependencies` sur la version exacte contre laquelle les tests s'exécutent.

### CONFORMANCE:DRAWING {#conformance-drawing}

Cause. `checkDrawing` de `@gwenjs/plugin-conformance/drawing` a trouvé qu'un renderer ne dessine pas comme `#gwen/visual` le dit, ou que sa page ne peut pas être comparée. Un constat par cas qui diffère de la référence, avec le nom du cas et le premier pixel. Ou un seul constat qui dit pourquoi rien n'est comparé : la page ne dessine pas les cas de dessin, ses images ne se sont pas chargées, la densité n'est ni 1 ni 2 ou n'est pas celle du navigateur, la fenêtre n'est pas `DRAWING_VIEWPORT`, ou la capture ou la référence ne peut pas être lue. Aussi `checkHud` de `@gwenjs/plugin-conformance/hud`, quand un renderer n'affiche pas un texte comme `#gwen/hud` le dit, ou quand sa page ne peut pas être lue : la page ne lance pas `hudPage`, une étape est inconnue ou jamais prête, ou la densité, la fenêtre ou une capture est fausse. Aussi `checkClock` de `@gwenjs/plugin-conformance/clock`, quand un clip d'une page de `clockPage` ne montre pas la case de son temps de jeu, donc ne suit pas `engine.timeScale`, ou quand sa page ne peut pas être lue : la page ne lance pas `clockPage`, un cas est inconnu ou ne finit jamais, ou la densité, la fenêtre ou une capture est fausse. Aussi `checkBackdrop` de `@gwenjs/plugin-conformance/backdrop`, quand une carte ou une image de décor d'une page de `backdropPage` n'est pas dessinée, ordonnée ou stylée comme `#gwen/backdrop` le dit, dans un viewport ou dans deux, ou une carte fausse n'est pas dessinée comme en production : un pixel faux, une erreur donnée par le renderer, une page en développement, un décor dessiné avant que son image soit chargée, ou aucune image à une étape qui n'est pas la première ; ou quand sa page ne peut pas être lue : la page ne lance pas `backdropPage`, la page ne demande pas l'image de `early-set`, une étape est inconnue ou jamais prête, rien n'apparaît 5 s après la première étape jouée, ou la densité, la fenêtre ou une capture est fausse. Fix. Pour un cas, comparez votre renderer aux règles de `#gwen/visual`, ou de `#gwen/hud` pour `checkHud`. Pour un cas de `checkClock`, faites avancer le clip du `dt` de chaque pas, jamais au temps réel, et dessinez sa case. Pour `the reference is wrong at`, la faute vient du canvas du navigateur ou de la suite, pas de votre renderer. Sinon corrigez ce que le message dit de la page.

### CONFORMANCE:ERROR_PREFIX_FOREIGN {#conformance-error-prefix-foreign}

Cause. Un littéral de code d'un fichier `src` qui n'est pas un test a un préfixe autre que `gwen.errorPrefix`. Un littéral est le premier argument de `new <X>Error(...)`, avec `<X>` non vide (`new Error(...)` n'est pas lu), écrit comme une chaîne ou comme un gabarit sans substitution, et de la forme `PREFIX:CODE` (`^[A-Z][A-Z0-9_]*:[A-Z][A-Z0-9_]*$`). Un constat par littéral, sur son fichier et sa ligne ; le message nomme les deux préfixes, et un préfixe du framework comme `CORE` est étranger lui aussi. Il est aussi signalé sur `package.json`, sur la ligne de `gwen.errorPrefix`, quand cette valeur est égale au `gwen.errorPrefix` d'une base listée dans `gwen.extends` qui est installée et dont le `package.json` s'analyse, ou quand c'est une clé de `GWEN_ERROR_NAMESPACES` qui appartient à un autre paquet : le message nomme les deux paquets. La vérification ne s'exécute que lorsque `gwen.errorPrefix` est défini, et pour le profil `plugin` seulement. Un fichier de test, une relance d'une erreur attrapée et une comparaison comme `err.code === "X:Y"` ne sont pas lus. Fix. Écrivez chaque code du paquet `<errorPrefix>:<CODE>`, et définissez `gwen.errorPrefix` avec un préfixe qu'aucune base et aucun paquet du framework n'utilise.

### CONFORMANCE:ERROR_PREFIX_INVALID {#conformance-error-prefix-invalid}

Cause. `gwen.errorPrefix` n'est pas une chaîne, est vide, ou ne respecte pas `^[A-Z][A-Z0-9_]*$`. Un constat sur `package.json`, sur la ligne de la clé ; le message montre la valeur en JSON. Les littéraux de `src` ne sont pas lus tant que la valeur est invalide. La vérification ne s'exécute que lorsque `gwen.errorPrefix` est défini, et pour le profil `plugin` seulement. Fix. Définissez `gwen.errorPrefix` avec un nom en majuscules qui vous est propre, par exemple `"TINT"`.

### CONFORMANCE:EXPORTS_INVALID {#conformance-exports-invalid}

Cause. Une cible `exports` qui est une chaîne doit commencer par `./` et être un fichier du paquet. Une cible qui n'est ni une chaîne, ni un tableau, ni un objet, ni `null` est refusée. `null` est ignoré. `exports` absent, qui n'est pas un objet, ou vide est refusé, ainsi qu'un mélange de clés de sous-chemin et de clés de condition. Dans un objet de conditions, `types` doit être la première clé. `./internal`, `./internal/…` et une clé qui commence par `./internal*` sont refusés. Le profil `plugin` exige aussi `.` et `./module`. Un motif (`*`) n'est pas vérifié sur le disque. Fix. Faites commencer chaque cible chaîne par `./` vers un fichier du paquet, gardez `exports` comme un objet non vide d'une seule forme, mettez `types` en premier, retirez les sous-chemins internes, et ajoutez `.` et `./module` pour un plugin.

### CONFORMANCE:EXTENSION_ENTRY {#conformance-extension-entry}

Cause. Un paquet communautaire importe un paquet listé tel quel dans `gwen.extends`, et le spécificateur n'est pas `<base>/extension`. Un segment `internal` ou `wasm` reste `IMPORT_INTERNAL`, y compris dans un fichier de `dist`. Un segment `dist` ou `src` reste `IMPORT_DEEP`. La racine du paquet et tout autre sous-chemin, y compris `<base>/testing`, `<base>/module`, `<base>/extension/sub` et `<base>/extension.js`, sont `EXTENSION_ENTRY`. Un fichier de test peut importer la racine et `<base>/testing`. Dans `dist`, seul un spécificateur interne est signalé. La base est un nom de paquet, ni un paquet du framework ni un paquet interdit. Un paquet officiel garde `IMPORT_FOREIGN_PLUGIN`. Un constat par ligne d'import. Fix. N'importez que `<base>/extension` depuis une base.

### CONFORMANCE:EXTENSION_OFFICIAL {#conformance-extension-official}

Cause. Un paquet officiel (son nom commence par `@gwenjs/` et ce n'est pas un paquet du framework) liste au moins un nom de paquet valide, unique, et autre que le sien dans `gwen.extends`. Un constat, sur la ligne de la clé `gwen.extends` dans `package.json`. Le message nomme le paquet et chaque base listée. Un paquet communautaire, un paquet du framework, un `gwen.extends` absent, un tableau vide, et une valeur qui n'est pas un tableau sont acceptés. Une entrée qui n'est pas une chaîne, un nom répété, le nom du paquet lui-même, et une valeur qui n'est pas un nom de paquet sont laissés hors de ce message. La vérification s'exécute pour les deux profils. Fix. Retirez `gwen.extends`. Un paquet officiel ne nomme que les plugins de son propre paquet et les plugins du framework : utilisez `requires.services` ou `requires.optional` sur les contrats de schéma.

### CONFORMANCE:EXTENSION_PEER {#conformance-extension-peer}

Cause. Un nom de paquet retenu de `gwen.extends` (un nom de paquet valide, unique, et autre que celui de ce paquet) est absent de `peerDependencies`, est aussi listé dans `dependencies` ou `optionalDependencies`, a une plage de pair qui n'est pas une plage semver utilisable, ou n'a pas d'épingle exacte dans `devDependencies` à l'intérieur de cette plage. Un pair absent est signalé sur la ligne de l'élément `gwen.extends`. Une entrée de `dependencies` ou `optionalDependencies` est signalée sur la ligne de cette clé. Une plage inutilisable (`*`, `x`, `X`, `x.x.x`, `>=0.0.0` ou `>=0.0.0-0` après normalisation, un spécificateur vide, `latest`, ou un spécificateur `workspace:`, `file:`, `link:` ou `npm:`) est signalée sur la ligne de la clé du pair, et l'épingle n'est pas vérifiée. Une plage utilisable sans épingle exacte est signalée sur la ligne de l'élément `gwen.extends`. Une épingle qui n'est pas une version exacte, ou qui ne satisfait pas la plage (préversion comprise), est signalée sur la ligne de la clé `devDependencies`. Un constat par base et par problème. Une section qui n'est pas un objet est ignorée. La vérification s'exécute pour le profil `plugin` seulement. Fix. Déclarez la base dans `peerDependencies` sur une plage semver utilisable, gardez-la hors de `dependencies` et `optionalDependencies`, et épinglez une version exacte à l'intérieur de cette plage dans `devDependencies`.

### CONFORMANCE:FREE_NAME {#conformance-free-name}

Cause. Un script compilé qu'`exports` atteint lit un nom qu'une entrée du framework exporte, sans le déclarer ni l'importer. Un jeu n'applique ses auto-imports qu'à ses propres sources, et `gwenLibrary()` n'en ajoute aucun : le joueur reçoit une `ReferenceError`. Un constat par nom du paquet, à sa première utilisation, par chemin de fichier puis position. Un nom que seul un module d'un satellite donne, comme `useInput` de `@gwenjs/input`, n'est pas vu. La vérification s'exécute pour les profils `plugin` et `kit`, seulement quand `exports` n'a aucun constat. Fix. Écrivez dans la source l'import que donne l'indication, puis reconstruisez le paquet. Un nom que seule une entrée de test exporte n'a pas d'import à écrire : retirez la lecture.

### CONFORMANCE:HOOK_DYNAMIC_NAME {#conformance-hook-dynamic-name}

Cause. Le nom passé à `emit`, `callHook`, `callHookParallel` ou `callHookWith` n'est ni une chaîne littérale, ni un gabarit sans substitution, ni un identifiant qui désigne une `const` chaîne littérale du même fichier : la vérification ne peut pas le lire. Un constat par appel. Un appel par alias (`const fire = engine.hooks.callHook`) n'est pas un site d'émission et n'est pas vérifié. Fix. Passez une chaîne littérale, ou une `const` initialisée avec une chaîne littérale, comme nom du hook.

### CONFORMANCE:HOOK_FOREIGN_NAMESPACE {#conformance-hook-foreign-namespace}

Cause. Un nom déclaré avec `defineHooks` ou dans une augmentation `GwenRuntimeHooks` de `@gwenjs/schema`, ou un nom passé à un appel d'émission, ne commence pas par `<hookNamespace>:`. `hookNamespace` est `gwen.hookNamespace` dans `package.json`. La vérification est ignorée quand cette valeur est absente ou invalide. Fix. Renommez le hook en `<hookNamespace>:<action>`.

### CONFORMANCE:HOOK_NAMESPACE_INVALID {#conformance-hook-namespace-invalid}

Cause. `gwen.hookNamespace` n'est pas une chaîne, ne respecte pas `^[a-z][a-z0-9-]*$`, est l'un des espaces de noms réservés du cœur (`engine`, `entity`, `scene`, `plugin`, `actor`, `prefab`, `service`), ou est un espace de noms du framework (`viewport`, `camera`, `physics`, `physics3d`). Il est aussi signalé quand il est absent et que le paquet déclare ou émet un hook. Les vérifications de format et de nom réservé donnent un constat sur la ligne 1 de `package.json`. Il est aussi signalé quand la valeur est égale au `gwen.hookNamespace` d'une base listée dans `gwen.extends` qui est installée et dont le `package.json` s'analyse : un constat par base dans ce cas, sur la même ligne, et le message nomme les deux. Une base qui ne peut pas être résolue ou analysée est laissée hors de cette comparaison. Fix. Réglez `gwen.hookNamespace` sur un nom en minuscules qui vous est propre, par exemple `"myplug"`, et ne réutilisez pas le hookNamespace d'une base.

### CONFORMANCE:HOOK_RESERVED {#conformance-hook-reserved}

Cause. Un appel d'émission (`emit`, `callHook`, `callHookParallel`, `callHookWith`) utilise un nom dont l'espace de noms est réservé par le cœur (`engine`, `entity`, `scene`, `plugin`, `actor`, `prefab`, `service`) ou appartient à un paquet du framework (`viewport`, `camera`, `physics`, `physics3d`). Fix. Écoutez ce hook avec `useHook`, et émettez un hook de votre propre espace de noms.

### CONFORMANCE:HOOK_UNDECLARED {#conformance-hook-undeclared}

Cause. Un appel d'émission utilise un nom de l'espace de noms du paquet qu'aucun fichier du paquet ne déclare, ni avec `defineHooks`, ni dans une augmentation `GwenRuntimeHooks` de `@gwenjs/schema`. La vérification est ignorée quand `gwen.hookNamespace` est absent ou invalide. `runPluginConformance` renvoie aussi ce code quand un plugin émet à l'exécution un nom qu'il n'a pas déclaré avec `defineHooks` ni dans une augmentation `GwenRuntimeHooks`. Le même nom, pour une fabrique, donne un seul constat. Les noms des espaces `engine`, `entity`, `scene`, `plugin`, `actor`, `prefab` et `service` (`packages/schema/src/runtime-hooks.ts:234`) et des espaces du framework (`packages/schema/src/runtime-hooks.ts:251`) sont ignorés ici, parce que la vérification statique en est responsable. Une émission non déclarée vers un espace du framework, à l'exécution, est seulement un constat statique. Une exception inattendue de la vérification `hooks` est aussi signalée sous ce code, parce que l'enveloppe d'appel utilise le code de chaque vérification (`packages/plugin-conformance/src/runtime/run-checks.ts:121`). Fix. Déclarez le hook avec `defineHooks`, ou ajoutez-le à une augmentation `GwenRuntimeHooks`.

### CONFORMANCE:IMPORT_DEEP {#conformance-import-deep}

Cause. Un import dépasse les points d'entrée publics : un spécificateur `@gwenjs/<paquet>/dist/…`, un segment `dist` ou `src` d'une base communautaire listée telle quelle dans `gwen.extends` (`<base>/dist/…`, `<base>/src/…`), un sous-chemin qui n'est pas un point d'entrée d'un paquet du framework (par exemple `@gwenjs/core/nope`), un spécificateur relatif qui sort de la racine du paquet, ou un chemin absolu ou une URL `file:`. Un constat par ligne d'import. Dans un fichier de test, un sous-chemin de `@gwenjs/plugin-conformance` autre que `/runtime` et `/vitest` est aussi signalé. Un segment `src` d'un paquet `@gwenjs/*` n'est pas ce code. Fix. Importez un point d'entrée public du paquet du framework, gardez les imports relatifs dans le paquet, et importez `<base>/extension` depuis une base listée.

### CONFORMANCE:IMPORT_FORBIDDEN_ENTRY {#conformance-import-forbidden-entry}

Cause. Import d'un point d'entrée du framework qu'un plugin ne peut pas utiliser ici : `@gwenjs/app`, `@gwenjs/vite`, `@gwenjs/physics2d`, `@gwenjs/physics3d` ou `@gwenjs/physics3d-fracture` (tout sous-chemin), ou un point d'entrée réservé aux tests (`@gwenjs/core/testing`, `@gwenjs/core/node`, `@gwenjs/renderer-core/testing`) importé depuis `src`. Un fichier de test peut importer les points d'entrée réservés aux tests : un fichier `*.test.*` ou `*.spec.*`, ou un fichier sous `tests/`, `test/` ou `__tests__/`, ou un fichier `*.setup.*` à la racine du paquet. Un fichier de test peut aussi importer la racine de `@gwenjs/app` et de `@gwenjs/vite` quand `devDependencies` liste ce paquet, pour lancer un vrai build ; un sous-chemin de l'un ou de l'autre, `src`, et un paquet que seuls `peerDependencies` ou `dependencies` listent gardent ce code. Fix. Déplacez l'import dans un fichier de test, ajoutez `@gwenjs/app` ou `@gwenjs/vite` à `devDependencies`, ou utilisez un point d'entrée d'exécution du framework.

### CONFORMANCE:IMPORT_FOREIGN_PLUGIN {#conformance-import-foreign-plugin}

Cause. Un import nomme un autre plugin : un paquet `@gwenjs/*` qui n'est pas un paquet du framework, ou un paquet de `node_modules` (cherché depuis la racine du paquet puis ses ancêtres) dont le `package.json` a `gwen.type` `"plugin"` ou liste `@gwenjs/core` dans `peerDependencies` ou `dependencies`. Le profil `kit` accepte un plugin. Un kit (`gwen.type` `"kit"`) est étranger aussi : l'importer donne ce code, pour le profil `plugin` comme pour le profil `kit`. Un paquet non installé, ou dont le `package.json` est illisible, n'est pas un plugin. Dans un fichier de test, `@gwenjs/plugin-conformance`, `@gwenjs/plugin-conformance/runtime`, `@gwenjs/plugin-conformance/vitest`, `@gwenjs/plugin-conformance/drawing`, `@gwenjs/plugin-conformance/drawing-page`, `@gwenjs/plugin-conformance/hud`, `@gwenjs/plugin-conformance/hud-page`, `@gwenjs/plugin-conformance/clock`, `@gwenjs/plugin-conformance/clock-page`, `@gwenjs/plugin-conformance/backdrop` et `@gwenjs/plugin-conformance/backdrop-page` ne sont pas signalés. Un paquet communautaire (un nom hors de `@gwenjs/`) qui liste `<base>` tel quel dans `gwen.extends` ne signale pas `<base>/extension` sous ce code : les autres spécificateurs de cette base sont `EXTENSION_ENTRY`, `IMPORT_INTERNAL` ou `IMPORT_DEEP`. `<base>` est un nom de paquet, ni un paquet du framework ni un paquet interdit. Une entrée qui n'est pas un nom de paquet, par exemple `@gwenjs/camera2d/sub`, n'est pas une base : ce code s'applique encore quand le paquet installé est un plugin. Un paquet officiel garde ce code pour une base listée. Fix. Partagez l'état par un service ou un paquet du framework. Une extension communautaire n'importe que `<base>/extension`.

### CONFORMANCE:IMPORT_INTERNAL {#conformance-import-internal}

Cause. Un spécificateur `@gwenjs/<paquet>/internal`, ou avec un segment `wasm` (`@gwenjs/core/wasm/light`), dans `src`, dans un fichier de test, ou inclus dans `dist` (fichiers `.js`, `.mjs`, `.cjs`, `.d.ts`, `.d.mts` et `.d.cts`). Les mêmes segments d'une base communautaire listée telle quelle dans `gwen.extends` (`<base>/internal`, `<base>/wasm`) sont signalés de la même façon, y compris quand le fichier est dans `dist`. Les imports, `export … from`, `import("…")`, `require("…")`, `import x = require("…")` et les types `import("…")` sont lus (un import dynamique quoi qu'il suive son premier argument). Un constat par ligne d'import. Fix. Utilisez un point d'entrée public du paquet du framework, ou `<base>/extension` depuis une base listée.

### CONFORMANCE:IMPORT_NOT_PUBLIC {#conformance-import-not-public}

Cause. Un nom importé d'un point d'entrée du framework n'est pas dans l'API publique de ce point d'entrée : un import nommé, un ré-export (`export { x } from`), un import par défaut d'un point d'entrée sans export par défaut, ou une propriété lue sur un import d'espace de noms (`ns.name`, `ns["name"]`, `ns.Type`). Une propriété lue est ignorée là où une fonction, un bloc, un `for` ou un `catch` englobant redéfinit le nom de l'espace de noms. Les noms viennent de `FRAMEWORK_ENTRIES`, généré depuis les fichiers `public-api.snap.json` du framework (valeurs et types). Un constat par nom, sur la ligne du nom. Le même code est signalé pour un nom importé de `<base>/extension`, où `<base>` est un paquet communautaire listé tel quel dans `gwen.extends` et la base est installée avec un `package.json` qui s'analyse. Les noms publics sont les valeurs et les types exportés par le fichier de types de `exports["./extension"]` (`types`, puis `types.import`, puis `import`). Un import nommé réservé aux types est vérifié comme un import de valeur. Une base qui ne peut pas être résolue, ou dont le `package.json` ne peut pas être analysé, n'est pas signalée sous ce code. Un fichier sous `dist` n'est pas vérifié pour ces noms. Quand ce fichier de types n'est pas sur le disque, un constat sur la ligne du spécificateur dit que le spécificateur déclare ce chemin, qui n'est pas construit. Quand la cible `./extension` ne nomme aucun fichier de types et aucun fichier d'import, un constat sur la ligne du spécificateur le dit. Fix. Utilisez un nom que le point d'entrée public exporte.

### CONFORMANCE:IMPORT_UNDECLARED {#conformance-import-undeclared}

Cause. Un fichier importe un paquet du framework que `package.json` ne déclare pas : dans `src`, dans `peerDependencies` ; dans un fichier de test, dans `peerDependencies` ou `devDependencies`. Un paquet listé seulement dans `dependencies` n'est pas déclaré. Un constat par ligne d'import. Le profil `kit` signale de même un plugin que le kit importe. Sa vérification `kit-entries` le signale aussi, une fois par entrée et par paquet, quand le `.js` ou le `.d.ts` construit d'une entrée atteint un paquet que ni `peerDependencies` ni `dependencies` ne listent. Fix. Ajoutez le paquet à `peerDependencies`. Pour `kit-entries`, `dependencies` est accepté aussi.

### CONFORMANCE:INVALID_SPEC {#conformance-invalid-spec}

Cause. `checkPluginPackage` a reçu un `profile` qui n'est ni `"plugin"`, ni `"package"`, ni `"framework"`, ni `"kit"`, un `lockfileBase` mauvais ou vide, aucun `pnpm-lock.yaml` sur la référence ou à la racine du paquet, une `lockfileVersion` autre que 9.0, ou un git qui ne peut pas démarrer. Un `profile` invalide renvoie ce seul constat et n'exécute aucune vérification. Chaque cas de lockfile donne un constat de la vérification `lockfile`, et les autres vérifications s'exécutent. `runPluginConformance` renvoie aussi ce code et une liste `checks` vide quand la spec d'exécution est invalide ou que le paquet construit ne peut pas être chargé, et il ne lance pas d'exception. `factories` doit lister au moins une fabrique, et chaque `export` doit être une chaîne non vide. `packageName` doit être une chaîne non vide égale au `name` de `<root>/package.json`, où `root` vaut par défaut le répertoire de travail du processus. `frames`, s'il est donné, doit être un entier supérieur ou égal à 1. `variant`, s'il est donné, doit être `"light"`, `"physics2d"` ou `"physics3d"`. Le même code est renvoyé quand `<root>/package.json` est absent, illisible ou n'est pas du JSON valide ; quand `exports` n'est pas un objet ; quand `exports["."].import` (et `exports["./module"].import` quand ce sous-chemin est présent) n'est pas une chaîne `./` non vide qui se résout vers un fichier sous la racine du paquet ; quand cette cible est hors de la racine ou sous `src` ; ou quand un `export` de fabrique n'est pas exporté par le point d'entrée construit. `spec.bases`, s'il est donné, doit être une liste d'objets, et chaque entrée doit avoir un `packageName` et un `export` qui sont des chaînes non vides. Le chargeur résout chaque paquet de `spec.bases` depuis la racine du paquet et ses ancêtres, lit `exports["."].import`, et exige que cet export soit une fonction. Un paquet hors de la fermeture transitive de `gwen.extends` donne ce code, de même qu'un nom de `gwen.extends` qui n'a aucune entrée dans `spec.bases`. Le message nomme `factories`, l'export, les deux noms de paquet, `frames` et le minimum 1, les trois variantes, `bases`, le paquet, la racine, `gwen.extends` ou `spec.bases`, selon le cas. Le chargeur lit seulement le point d'entrée construit et ne lit pas `<root>/src`. Une fabrique `frameworkProviders` qui lève, ou dont le nom de plugin n'est pas dans `FRAMEWORK_PLUGIN_NAMES`, donne ce code et `checks` reste vide. Une `fixture` qui lève donne aussi ce code. La vérification `frames` le signale, donc `checks` liste les vérifications qui ont tourné. Fix. Passez `"plugin"`, `"package"`, `"framework"` ou `"kit"` comme `profile`. Pour le lockfile, passez une référence qui contient `pnpm-lock.yaml` à la racine du paquet, commitez le lockfile, et utilisez le lockfile v9. Pour une spec d'exécution, listez au moins une fabrique, réglez `packageName` sur le nom du paquet, pointez `exports["."].import` vers le point d'entrée construit, et passez une entrée `spec.bases` pour chaque nom de `gwen.extends`.

### CONFORMANCE:KIT_ENTRY {#conformance-kit-entry}

Cause. Profil `kit` seulement : la vérification `kit-entries` suit les imports relatifs de chaque entrée de code de `exports` dans le build, quand `exports` n'a aucun constat. L'entrée `.` charge un peer optionnel par des imports statiques de bout en bout, atteint `#gwen/visual` ou `#gwen/hud` dans son `.js`, ou nomme un peer optionnel dans son `.d.ts` (`import type`, `import("x").T`, `export … from`, `/// <reference types>`). `./module` charge un peer optionnel par un import statique. Une entrée autre que `.` et `./module` exige deux peers optionnels ou plus par des imports statiques. `./module` apporte un paquet obligatoire (ni `@gwenjs/core`, ni `kit`, `schema` ou `math`) qu'aucune autre entrée n'importe, par un import statique `<paquet>/module` ou par le `package` d'un slot. Pour les slots, la vérification importe le `./module` compilé et appelle `modules()` avec les options par défaut, jamais `load` ; un `./module` impossible à importer, ou un `modules()` qui lève, est un constat. Un `import()` d'un peer optionnel est accepté. Un constat par entrée et par paquet ou contrat, sur le fichier qui porte l'import. Un paquet déclaré peer obligatoire et importé par le code du jeu est permis : c'est un choix humain que la vérification ne juge pas. Fix. Chargez le peer avec `import()`, sortez l'import ou le type de l'entrée, ou rendez le peer obligatoire. Déplacez le code qui a besoin d'un renderer vers une autre entrée, comme `./look`. Donnez un seul peer optionnel à chaque entrée. Faites d'un paquet que seul `./module` apporte un peer optionnel, et apportez-le avec `optionalModule()`.

### CONFORMANCE:KIT_NAME {#conformance-kit-name}

Cause. Profil `kit` seulement, par la vérification `kit-names` : un nom qu'un jeu partage n'a pas le préfixe `<gwen.hookNamespace>:`. Lu dans chaque fichier script de `src` qui n'est pas un test : la chaîne littérale donnée à une fonction `define*` importée de `#gwen/*` ou d'un paquet `@gwenjs/*`, en premier argument ou comme `name` d'un premier objet, aussi sous un alias ou un import d'espace de noms ; le `name` que renvoie la fabrique de `definePlugin` ou de `defineRendererService` ; la clé de `engine.provide`, ou de `provide` sur le premier paramètre d'un `setup` ; `name` et `provides` de `addPlugin`. `gwen.provides` est lu aussi. Le nom d'un plugin peut être l'espace de noms seul. `defineAsset`, `defineCollisions`, `defineGwenModule`, `definePhysicsModule` et `definePrefab` ne sont pas lus. Un nom qui n'est pas un littéral n'est pas vu, ni les clés d'action de `defineInputSchema`. Sans `gwen.hookNamespace`, sans hook et avec au moins un nom, c'est un seul constat sur `package.json`. Fix. Écrivez le nom que donne l'indication, et utilisez-le partout où l'ancien servait. Ajoutez `gwen.hookNamespace` dans `package.json` quand il manque.

### CONFORMANCE:LOCKFILE_DRIFT {#conformance-lockfile-drift}

Cause. Quand `lockfileBase` est donné, un paquet tiers de `pnpm-lock.yaml` (un nom qui ne commence pas par `@gwenjs/`) a été ajouté, retiré, ou résolu vers un autre ensemble de versions que sur cette référence git. La version est le texte d'une clé `packages:` ou `snapshots:` après le nom et avant le premier `(`. Un constat par nom, sur la première clé du nouveau fichier ; un paquet retiré est signalé sur `<ref>:pnpm-lock.yaml`. Fix. Commitez le `pnpm-lock.yaml` mis à jour et relisez le changement tiers, ou épinglez le paquet. Une installation de pile ne doit déplacer que les paquets `@gwenjs`.

### CONFORMANCE:MANIFEST {#conformance-manifest}

Cause. Le profil `plugin` ne met pas `gwen.type` à `"plugin"`, ou le profil `kit` à `"kit"`, `license` est vide ou absent, aucun fichier LICENSE n'est à la racine, ou `package.json` manque, est illisible, ou n'est pas du JSON valide. Un `gwen.extends` mal formé est le même code, quel que soit le profil : la valeur n'est pas un tableau (ligne de la clé), une entrée n'est pas une chaîne (ligne de cette entrée), un nom de paquet est listé deux fois (ligne de l'entrée suivante), le paquet liste son propre nom (ligne de cette entrée), ou une entrée n'est pas un nom de paquet (ligne de cette entrée). Un nom de paquet est un `@scope/` facultatif plus un segment, sans `/` supplémentaire, sans espace et sans majuscule. Un champ absent et un tableau vide ne sont pas des constats. Un `gwen.provides` ou un `gwen.requires` mal formé est le même code, quel que soit le profil : `provides` n'est pas un tableau (ligne de la clé), une entrée n'est pas une chaîne non vide (ligne de cette entrée), un nom est listé deux fois (ligne de l'entrée suivante), `requires` n'est pas un objet (ligne de la clé), `requires` a une clé autre que `plugins`, `services` et `optional` (ligne de cette clé), ou l'une de ces trois clés n'est pas un tableau de noms non vides. Un champ absent, une clé absente et une liste vide ne sont pas des constats, et les autres clés directement sous `gwen` ne sont pas lues. Un écart entre ce champ et le plugin est le même code : avec `gwen.type` égal à `"plugin"`, la vérification d'exécution `manifest-contract` compare `gwen.provides`, `gwen.requires.plugins`, `gwen.requires.services` et `gwen.requires.optional` à l'union de toutes les fabriques de `spec.factories`, sous forme de listes triées sans doublon (une clé absente est une liste vide, et `requires.plugins` est comparé par nom de plugin). Un constat par clé différente, sur la ligne de cette clé, sinon de `gwen` ; quand la vérification statique signale un problème dans `gwen.provides` ou `gwen.requires`, aucune clé n'est comparée. Un constat par problème. Fix. Réglez `gwen.type` et un `license` non vide, ajoutez `LICENSE`, `LICENSE.md` ou `LICENSE.txt`, et écrivez du JSON valide. Écrivez `gwen.extends` comme un tableau de noms de paquets, par exemple `["fixture-base"]`. Écrivez `gwen.provides` comme un tableau de clés de service et `gwen.requires` comme un objet avec les clés `plugins`, `services` et `optional`, chacune un tableau de noms listés une seule fois. Pour un écart, réglez chaque clé différente sur la liste que le constat affiche.

### CONFORMANCE:MODULE_TYPES {#conformance-module-types}

Cause. Un fichier module qui importe le `./module` compilé et renvoie un appel de ce module, options comprises, ne peut pas émettre ses déclarations avec l'API TypeScript : le type de l'appel ne peut pas être nommé, par exemple TS2883 pour un type d'un autre fichier de déclarations, ou TS4023 pour un type que `module.d.ts` déclare sans l'exporter. Un kit qui apporte le plugin ne compile pas. Un constat par type, sur la ligne `./module` de `exports` ; le message nomme le type. Les peers du paquet et `@gwenjs/kit` sont résolus depuis son `node_modules`. Un module sans option passe. La vérification s'exécute pour le profil `plugin` seulement, quand `exports` n'a aucun constat. Fix. Exportez le type nommé depuis l'entrée `./module`.

### CONFORMANCE:NOT_COMPILED {#conformance-not-compiled}

Cause. Un script construit qu'`exports` atteint (imports relatifs statiques et dynamiques, motifs et alias `#` compris) n'a pas été compilé par `gwenLibrary()` : il manque un nom, un `deps` ou un contexte asynchrone, que le jeu n'ajoute que dans ses propres sources. Un constat par paquet, sur le premier de ces fichiers par chemin, avec ses premières définitions. Un système ou un layout déclaré avec `let` ou `var`, et une fonction `define*` appelée à travers une variable, sont signalés même quand `gwenLibrary()` les a construits. Il est aussi signalé quand un fichier construit a besoin de la règle et que `@gwenjs/vite` ne se charge pas. La vérification s'exécute pour les profils `plugin` et `kit`, seulement si `exports` n'a aucun constat. Fix. Construisez le paquet avec `gwenLibrary()` de `@gwenjs/vite`, déclarez avec `const`, et appelez la fonction `define*` importée elle-même. Quand `@gwenjs/vite` manque, lancez `pnpm add -D @gwenjs/vite`.

### CONFORMANCE:PEER_RANGE {#conformance-peer-range}

Cause. Un paquet du framework (une clé de `FRAMEWORK_RANGES`) est listé dans `dependencies` ou `optionalDependencies` (quel que soit le spécificateur), ou son spécificateur dans `peerDependencies` n'est pas exactement la plage de `FRAMEWORK_RANGES` (égalité stricte des chaînes, sans analyse semver). Le groupe lié utilise `CORE_RANGE`. `@gwenjs/math` peut rester dans `dependencies` ou `optionalDependencies` avec n'importe quel spécificateur ; son pair doit quand même être sa propre plage. Une section qui n'est pas un objet est ignorée. Un spécificateur qui n'est pas une chaîne est affiché avec `JSON.stringify`. Un paquet hors de `FRAMEWORK_RANGES` est ignoré. Un constat par clé, sur la ligne de la clé dans `package.json`. La vérification s'exécute pour le profil `plugin` seulement, y compris quand `exports` a un constat. Fix. Déclarez le paquet dans `peerDependencies` sur sa plage `FRAMEWORK_RANGES`, et épinglez-le exactement dans `devDependencies`. Retirez-le de `dependencies`, sauf `@gwenjs/math`.

### CONFORMANCE:PEER_UNUSED {#conformance-peer-unused}

Cause. Un paquet du framework (une clé propre de `FRAMEWORK_RANGES`) ou une base listée dans `gwen.extends` est listé dans `peerDependencies` et aucun fichier script de `src` qui n'est pas un test ne l'utilise. Un usage est un spécificateur de module lu par le parcours des imports (`import`, `export … from`, `import type`, `export type … from`, `import("…")`, `require("…")`) ou un `declare module "<paquet>"` dont le nom est une chaîne. Un sous-chemin comme `@gwenjs/kit/plugin` compte pour `@gwenjs/kit`, et `<base>/extension` compte comme un usage de la base. Un `declare module` dans un script de `src` qui n'est pas un test, ou dans un fichier `.d.ts`, `.d.mts` ou `.d.cts` sous `src`, compte. Un import présent seulement dans un test ne compte pas. Un paquet qui n'est ni un paquet du framework ni une base listée n'est pas signalé. `src` n'est lu que lorsque le paquet déclare un tel pair. Un constat par pair, sur la ligne de la clé dans `package.json`. La vérification s'exécute pour le profil `plugin` seulement. Fix. Retirez le paquet de `peerDependencies`, ou importez-le depuis `src`.

### CONFORMANCE:PRIVATE_EXPORT {#conformance-private-export}

Cause. Une valeur exportée par un sous-chemin de `exports` (tout sous-chemin listé, public ou non) commence par `_`. Les noms qui commencent par `__` ne sont pas lus. Un constat par valeur, sur le fichier de types construit. Fix. Renommez la valeur sans le tiret bas, ou cessez de l'exporter.

### CONFORMANCE:PUBLINT {#conformance-publint}

Cause. `publint --strict` signale un message, et les avertissements comptent comme des erreurs. Le constat reprend le texte de publint et pointe la ligne du champ dans `package.json`. Il est aussi signalé quand publint ne peut pas empaqueter ou lire le paquet. La vérification ne s'exécute que si `exports` n'a aucun constat. Fix. Changez le champ comme le message l'indique.

### CONFORMANCE:README_EXPORT_MISSING {#conformance-readme-export-missing}

Cause. Un nom listé dans `public-api.snap.json` (une valeur ou un type, de n'importe quel sous-chemin) n'est pas écrit dans le `README.md` du paquet comme identifiant entier : `readyState` ne mentionne pas `ready`. Un constat par nom distinct, pour le premier sous-chemin qui le liste. Le nom `default` n'est jamais exigé. Un `README.md` absent donne un seul constat, `README.md is missing` ; un `README.md` qui existe mais ne peut pas être lu (par exemple un dossier) donne un seul constat, `README.md cannot be read (<code>)`. La vérification lit le snapshot après une écriture et ne s'exécute que si `exports` n'a aucun constat. Fix. Documentez le nom dans `README.md`, ou cessez de l'exporter.

### CONFORMANCE:RUNTIME_COMPOSABLE_CONTEXT {#conformance-runtime-composable-context}

Cause. Un export fonction de l'entrée racine construite, dont le nom commence par `use` ou `on` suivi d'une majuscule, ne lève pas, appelé sans argument, une erreur dont `code` est une valeur de `GwenContextErrorCodes` (`packages/kit/src/context-errors.ts:14`) et dont `composable` est égal à ce nom d'export (`packages/kit/src/context-errors.ts:103`). La comparaison lit `code` et `composable`. Elle n'utilise pas `instanceof`. Une entrée sans un tel export passe. Le message nomme l'export, et nomme les deux noms quand `composable` est un autre nom. Fix. Levez cette erreur depuis l'export, avec `composable` égal à son nom.

### CONFORMANCE:RUNTIME_DEV_WARNING {#conformance-runtime-dev-warning}

Cause. Le journal du moteur a enregistré une entrée de niveau `warn` ou `error` pendant l'exécution (`packages/schema/src/logger-structured.ts:2`). Le message nomme cette entrée. `debug` et `info` ne sont pas signalés. L'avertissement de budget de frame du moteur n'est pas compté : il lit l'horloge. Le moteur copie un événement du bus dans ce journal (`packages/core/src/engine/engine-error-policy.ts:408`) avec le même message et `payload.code` égal au code de l'événement. Cette copie n'est pas un second constat. Fix. Retirez l'appel `warn` ou `error`.

### CONFORMANCE:RUNTIME_EXTENSION {#conformance-runtime-extension}

Cause. La vérification ne s'exécute que si `spec.bases` est une liste non vide. Pour chaque fabrique elle ouvre un moteur par règle, et un de plus par base directe pour RX4 et RX5. Une base directe est un paquet de `spec.bases` nommé dans le `gwen.extends` de ce paquet. La comparaison lit `code` et les champs de l'erreur. Elle n'utilise pas `instanceof`. `usePlugin` n'est pas utilisé pour les règles qui lisent un rejet. RX1 : avec les fournisseurs seuls, `engine.use` rejette avec le code d'erreur de dépendance, la liste non satisfaite contient `{ kind: "plugin", name }` pour chaque plugin de base directe, et `getStats().plugins` est égal à la valeur d'avant. RX2 : après les fournisseurs et les bases, `engine.use` aboutit et `plugins` est égal à cette base plus l'extension. RX3 : après `use` puis `unuse`, `hookListeners` et `plugins` sont égaux à la valeur d'avant `use`, les `registrations` de `<namespace>:extension` de chaque base directe sont égales à la valeur d'avant, les clés `provides` de la base restent injectables, et une frame de plus est silencieuse. Un `unuse` qui lève, ou un événement d'erreur émis pendant `unuse`, donne un constat et le message nomme le texte levé. Les règles suivantes s'exécutent encore. RX4 : `unuse` de chaque base directe, pendant que l'extension est installée, rejette avec `CORE:PLUGIN_IN_USE` et `dependents` contient l'extension. RX5 : pour chaque base directe, les bases sont installées dans l'ordre de `spec.bases` et la copie remplace cette base à sa position. Le `extensionApi.major` de la copie est augmenté de un, et `engine.use` de l'extension rejette avec `CORE:PLUGIN_EXTENSION_API_MISMATCH`. Une base suivante dont l'installation rejette est passée et ne donne pas de constat. Une installation de copie qui lève donne un constat et ne sort pas de la vérification. Quand l'entrée objet de l'extension pour cette base a un `minor` supérieur à 0, une seconde copie utilise ce `minor` moins 1. Un plugin de base sans `extensionApi` donne un constat. Un message commence par `RX1`, `RX2`, `RX3`, `RX4` ou `RX5`. Fix. Déclarez chaque base directe comme `{ name, extensionApi }`, libérez ses enregistrements dans `teardown`, et retirez l'extension avant la base.

### CONFORMANCE:RUNTIME_EXTENSION_API {#conformance-runtime-extension-api}

Cause. La vérification ne s'exécute que si `package.json` `exports` contient `"./extension"`. Un paquet avec cet export et sans `gwen.hookNamespace` donne un constat. Une fabrique est concernée quand elle déclare `extensionApi` ou quand `provides` contient `<hookNamespace>:extension`. Au moins une fabrique doit être concernée. Pour chacune, `extensionApi` doit être défini, `provides` doit contenir cette clé, et après `engine.use` l'`extensionApi` du service est égal en profondeur à celui du plugin et `registrations` vaut 0. Le message commence par `RB1`. Fix. Définissez `gwen.hookNamespace`, déclarez `extensionApi`, fournissez `<hookNamespace>:extension` dans `setup`, et partez de `registrations` à 0.

### CONFORMANCE:RUNTIME_FRAME_EVENT {#conformance-runtime-frame-event}

Cause. `engine.errors` a émis un événement de niveau `warning`, `error` ou `fatal` pendant les frames, et le code n'était pas `CORE:QUERY_PER_ENTITY_PATH`. Le message nomme le code de l'événement, le message de l'événement et la frame. Un événement `fatal` met le moteur en faute, donc le `advance` suivant lève (`packages/core/src/engine/engine-loop.ts:178`). Cette exception reste dans la vérification, et l'événement est le constat. La frame est l'index commençant à 1 de cet `engine:update` : la troisième frame est 3. `engine.frameCount` pendant le hook est encore le compte précédent, car `frameCompleted` s'exécute après le hook (`packages/core/src/engine/engine-loop.ts:385`, `packages/core/src/engine/engine-loop.ts:427`, `packages/core/src/engine/engine-stats.ts:73`). Fix. Cessez d'émettre cet événement, ou baissez son niveau sous `warning`.

### CONFORMANCE:RUNTIME_MODULE {#conformance-runtime-module}

Cause. La vérification ne s'exécute que si `package.json` `exports` a `"./module"`. Un `./module` qui ne s'importe pas, ou dont l'export par défaut n'est pas un objet, donne un constat. `meta.name` de l'export par défaut est lu comme `validateGwenModule` le lit (`packages/kit/src/define-module.ts:69`) et doit être égal au nom du paquet. `setup` est appelé avec les `defaults` du module, ou `{}`, et un kit d'enregistrement (`packages/schema/src/module.ts:193`) : `addPlugin` enregistre, `addAutoImports`, `addVitePlugin`, `extendViteConfig` et `hook` sont inertes, et `options` vaut `{}`. Un `setup` qui lève donne un constat, et le message nomme la vérification et le texte levé. Chaque valeur enregistrée doit être un objet simple (`packages/app/src/app.ts:427`) avec `src` chaîne égal au nom du paquet (`packages/app/src/app.ts:428`), aucune valeur fonction (`packages/app/src/app.ts:351`), et `export` chaîne nommant une entrée de `spec.factories`. Une instance de plugin (`name` et `setup`) donne un constat. Le message nomme le paquet et la valeur observée. Quand la déclaration enregistrée a sa propre clé `name`, cette valeur doit être égale au nom de plugin de la fabrique nommée par `export`, et une différence donne un constat. La lecture n'est pas typée : une clé `name` absente n'est pas comparée (`packages/schema/src/module.ts:162`). `provides` n'est pas comparé par cette vérification. Une clé `requires` sur la déclaration est comparée sous `RUNTIME_REQUIRES`. Fix. Mettez `meta.name` au nom du paquet, passez à `addPlugin` une déclaration `{ src, export }` pour une fabrique de ce paquet, et mettez `name` au nom de plugin de cette fabrique quand la clé est présente.

### CONFORMANCE:RUNTIME_OPTIONS {#conformance-runtime-options}

Cause. Une fabrique fixe `invalidOptions`. `frameworkProviders` sont installés d'abord. `engine.use` doit rejeter avec `CORE:PLUGIN_OPTIONS_INVALID`. Une installation qui se résout donne un constat. Un rejet avec un autre code donne un constat, et le message nomme ce code et le texte levé. Une fabrique qui lève pendant sa construction avec ces options donne un constat. Le message nomme l'export et le texte levé. La vérification ne s'exécute pas quand `invalidOptions` est absent. Fix. Rejetez ces options depuis `options.validate` de `definePlugin`, avant `setup`.

### CONFORMANCE:RUNTIME_PER_ENTITY_PATH {#conformance-runtime-per-entity-path}

Cause. Une frame a émis `CORE:QUERY_PER_ENTITY_PATH` (`packages/core/src/engine/engine-errors.ts:344`). Le message nomme `context.api` et `context.phase`, par exemple `Query.each` et `engine:update` (`packages/core/src/engine/engine-internals.ts:154`). Ce code est réservé au mode dev : `warnPerEntityPath` ne fait rien quand `__GWEN_DEV__` est faux (`packages/core/src/engine/engine-internals.ts:143`). Un hook de système déclenche l'avertissement (`packages/core/src/context/scope.ts:125`, `packages/core/src/engine/engine-internals.ts:146`). Le hook `engine:before-update`, `engine:update` ou `engine:after-update` d'un plugin le déclenche aussi, quand `setup` le pose avec `engine.hooks.hook` sur son argument `engine` (`packages/core/src/engine/plugin-registry.ts:733`), ou avec `useHook` avant son premier `await` (`packages/core/src/hooks/use-hook.ts:85`, `packages/core/src/context/scope.ts:130`). Un handler qu'un tel hook appelle de façon synchrone journalise aussi, car il s'exécute dans ce hook. Un hook posé sur le vrai moteur avec `useEngine().hooks.hook`, un appel `useHook` après le premier `await` de `setup`, un hook d'acteur et `engine:render` ne sont pas signalés. Un système que le paquet exporte comme une fabrique normale est couvert. Le même événement n'est pas aussi signalé comme `RUNTIME_FRAME_EVENT`. Fix. Parcourez la requête par chunk (`for (const chunk of query)`).

### CONFORMANCE:RUNTIME_PROVIDES {#conformance-runtime-provides}

Cause. `frameworkProviders` sont installés, puis `engine.use`, sur un moteur par fabrique. Un rejet de `provide`, y compris un service en double, donne un constat. Le message contient le code d'erreur du moteur pour `provide`. Un rejet de dépendance n'est pas ce code. Un plugin qui fournit chaque clé déclarée passe, et un plugin sans `provides` aussi. Fix. Fournissez chaque clé déclarée dans `setup`, et déclarez chaque clé que vous fournissez.

### CONFORMANCE:RUNTIME_REENTRY {#conformance-runtime-reentry}

Cause. `use`, puis `unuse`, puis `use` à nouveau ne se résout pas. Le message contient le texte levé par ce second `use`. Quand le premier `use` rejette, cette vérification reste silencieuse. Fix. Faites réussir `setup` lors d'une seconde installation après `unuse`.

### CONFORMANCE:RUNTIME_REMOVE_LEAK {#conformance-runtime-remove-leak}

Cause. Après `unuse(name)`, une clé de `provides` est encore injectable, ou `hookListeners` ou `plugins` n'est pas la ligne de base lue après `frameworkProviders` et avant `use` (`packages/core/src/engine/gwen-engine.ts:571`). Le message pour des listeners en trop est `plugin "<name>" left 2 hook listeners after unuse (baseline 14, after 16)`. Un listener enregistré sur le vrai moteur (`useEngine()` pendant `setup`, `packages/core/src/engine/plugin-registry.ts:310`) n'est pas retiré : seul un hook passé par le proxy de `setup` est suivi (`packages/core/src/engine/plugin-registry.ts:727`, `packages/core/src/engine/hook-tracker.ts:27`). Un `provide` sur ce même moteur n'est pas retiré (`packages/core/src/engine/gwen-engine.ts:238`). Un plugin qui installe un système depuis `setup` est signalé ici et par `RUNTIME_REQUIRES` : le système est lui-même un plugin (`packages/core/src/system/runtime/define-system.ts:266`) et `unuse` du parent le laisse (`packages/camera-core/src/camera-core-plugin.ts:70`, `packages/core/src/engine/plugin-registry.ts:445`). Une frame de plus est avancée à `1/60`. Un événement du bus de niveau `warning`, `error` ou `fatal`, ou une entrée de journal `warn` ou `error`, depuis `unuse` jusqu'à cette frame, est un constat. Une copie de journal d'un événement du bus n'est pas un second constat (`packages/core/src/engine/engine-error-policy.ts:407`). Fix. Enregistrez les hooks et `provide` sur l'argument `engine` de `setup`, et exportez un système comme sa propre fabrique.

### CONFORMANCE:RUNTIME_REQUIRES {#conformance-runtime-requires}

Cause. `frameworkProviders` sont installés, puis une fabrique sœur de ce paquet quand `requires.plugins` la nomme, puis `engine.use`. Les plugins installés doivent être cette ligne de base plus le nom du plugin. Tout autre nom installé est une installation cachée, et le message liste les plugins installés. Un rejet de `use` qui n'est ni le code de dépendance du moteur ni un code de `provide` donne un constat, et le message porte le code du moteur, quand il y en a un, et le texte levé. Quand cette erreur de dépendance ne nomme aucune entrée que cette vérification autorise encore, la vérification reste silencieuse. Un plugin communautaire (`official` faux, ou un `packageName` hors de `@gwenjs/` quand `official` est absent) ignore les noms de `requires.plugins` qui ne sont ni de ce paquet ni des noms du framework. Un plugin officiel peut nommer une autre fabrique du même paquet. Un plugin officiel qui nomme autre chose donne un constat. Un plugin qui installe son propre système depuis `setup` est signalé : `CameraCorePlugin` le fait avec `CameraSystem` (`packages/camera-core/src/camera-core-plugin.ts:70`, `packages/camera-core/src/camera-system.ts:36`), et ce système est lui-même un plugin (`packages/core/src/system/runtime/define-system.ts:266`). Un plugin officiel compte une entrée objet `{ name, extensionApi }` de `requires.plugins` par `name`, comme une chaîne. `requirement-form` ne s'exécute que si `spec.bases` est une liste non vide. Une entrée chaîne qui nomme un plugin de base donne un constat, et le message dit object form. Un paquet listé dans `gwen.extends` sans entrée de `requires.plugins` qui le nomme donne un constat, et le message nomme ce paquet. Quand une déclaration de module a sa propre clé `requires`, cette valeur doit être égale au `requires` de l'instance par une comparaison structurelle qui ignore l'ordre des clés, et une différence donne un constat. Une clé `requires` absente n'est pas comparée. Fix. Déclarez l'exigence ferme, passez les plugins du framework dans `frameworkProviders`, exportez un système comme sa propre fabrique, et nommez une base avec `{ name, extensionApi }`.

### CONFORMANCE:RUNTIME_SHAPE {#conformance-runtime-shape}

Cause. L'export n'est pas une fonction, la fabrique lève, le retour n'est pas un plugin, ou le retour a une clé propre qui n'est pas dans `GWEN_PLUGIN_KEYS` (lu depuis `@gwenjs/schema`). Le message nomme le paquet et l'export, et nomme la clé quand elle est hors de cette liste, par exemple `onUpdate`. Un constat par fabrique en cause. Les autres vérifications restent silencieuses pour cet export. Fix. Exportez une fonction qui renvoie un plugin, et retirez cette clé. Un hook de frame appartient à un système ou à un acteur, pas à l'objet plugin.

### CONFORMANCE:RUNTIME_TEARDOWN {#conformance-runtime-teardown}

Cause. Après `engine.stop()` (`packages/core/src/engine/gwen-engine.ts:248`), `hookListeners` est au-dessus de la ligne de base d'avant `use`, un nom de plugin a été ajouté au-delà de cette ligne de base, ou une clé de `provides` est encore injectable. Un nom de plugin en trop donne un constat, et le message liste la ligne de base et les plugins après `stop`. `stop` exécute `teardownAll` (`packages/core/src/engine/gwen-engine.ts:277`, `packages/core/src/engine/plugin-registry.ts:461`) puis `clearHooks` (`packages/core/src/engine/gwen-engine.ts:278`, `packages/core/src/engine/hook-tracker.ts:36`), y compris les plugins installés comme `frameworkProviders`, donc le compte peut être plus bas que cette ligne de base. Il n'appelle pas `removeAllHooks` (`packages/core/src/engine/hook-dispatch.ts:254`). Un listener ou un `provide` sur le vrai moteur obtenu par `useEngine()` reste donc (`packages/core/src/engine/gwen-engine.ts:238`). `getStats()` reste lisible après `stop` (`packages/core/src/engine/gwen-engine.ts:571`). Fix. Enregistrez les hooks et `provide` sur l'argument `engine` de `setup`.

### CONFORMANCE:RUNTIME_TWO_ENGINES {#conformance-runtime-two-engines}

Cause. Deux moteurs installent chacun une nouvelle instance de fabrique, et `tryInject` renvoie le même objet pour une clé de `provides`, ou `unuse` sur le premier moteur retire une clé ou le plugin du second. Le second moteur avance ensuite une frame. Le message d'un service partagé nomme la clé. Un plugin qui n'est pas resté utilise `lost "<name>" on the other engine`, et ce message ne nomme pas une clé de service. Quand le premier `use` rejette, cette vérification reste silencieuse. Un hook qui lève sur cette frame donne un constat (`CORE:PLUGIN_RUNTIME_ERROR`), et le message contient le texte levé. Les autres événements de cette frame restent à la vérification des frames. Une copie de journal de cet événement n'est pas un second constat (`packages/core/src/engine/engine-error-policy.ts:407`). Fix. Créez le service dans `setup`, pour que chaque moteur ait son propre objet.

### CONFORMANCE:SIDE_EFFECTS {#conformance-side-effects}

Cause. `sideEffects` de `package.json` n'est ni `false` ni une liste de fichiers, ou un vrai bundle le dément. Pour chaque entrée de code de `exports`, un fichier qui importe seulement l'entrée est mis en bundle avec le Vite du `vitest` du paquet ; `#gwen/*` et les autres paquets restent externes. Le bundle ne peut garder que du code des fichiers listés (globs compris), et aucun code du paquet avec `false`. Un constat par entrée, qui la nomme. Il est aussi signalé quand l'entrée ne peut pas être mise en bundle. `false` laisse un bundler supprimer un import même quand le paquet n'est pas pur : la vérification lit le bundle et n'affirme rien de plus. La vérification s'exécute pour les profils `plugin` et `kit`, quand `exports` n'a aucun constat. Le profil `kit` refuse aussi un `define*` conservé : chaque entrée de code sauf `./module` est mise en bundle une seconde fois sans se fier à `sideEffects`, et chaque appel d'un `define*` de `#gwen/*` ou `@gwenjs/*` qui s'exécute à l'import et reste donne un constat par entrée et par appel, même dans un fichier listé ; `defineGwenModule` n'en est pas un. Le bundle décide, pas l'annotation : un appel annoté que le bundler supprime passe, un appel qu'un autre effet conserve ne passe pas. Un appel écrit dans une fonction n'est pas lu, même quand un appel de premier niveau exécute cette fonction. Fix. Mettez `sideEffects` à `false`, ou aux fichiers qui doivent s'exécuter à l'import, et placez les autres effets de premier niveau dans des fonctions. Pour un `define*` conservé, écrivez `/* @__PURE__ */` avant l'appel : lister le fichier ne l'excuse pas.

### CONFORMANCE:SNAPSHOT_MISMATCH {#conformance-snapshot-mismatch}

Cause. `public-api.snap.json` diffère des types construits de `exports` : une valeur, un type ou un sous-chemin est dans l'un et pas dans l'autre, ou le fichier manque, n'est pas du JSON valide, ou a une forme invalide. Le fichier liste, par sous-chemin, les `values` et `types` triés, au format gwen. Un sous-chemin dont le point d'entrée de module n'est pas construit (son fichier `types`, sinon son fichier `types.import`, sinon son fichier `import`) donne un constat. Un sous-chemin dont la cible ne nomme aucun de ces fichiers (par exemple `{ "default": "./dist/x.js" }`, une condition imbriquée ou un tableau) donne un constat aussi : `subpath "." declares no types or import file`. Une cible `null` bloque le sous-chemin et est ignorée. Une cible qui n'est pas un point d'entrée de module (un `.wasm`, un `.css`) ou un motif (`./x/*`) n'est jamais exigée. La vérification lit le paquet et ne modifie rien, sauf avec `--write` (CLI) ou `write: true` (`checkPluginPackage`, `checkSnapshot`) : le fichier est alors réécrit à partir du build avant la comparaison, au format gwen (JSON sur 2 espaces, saut de ligne final, noms triés), et il reste intact s'il contient déjà les mêmes noms. Les clés gardent l'ordre de l'ancien fichier, un nouveau sous-chemin suit dans l'ordre de `exports`, et un sous-chemin qui n'est plus dans `exports` est retiré ; sans ancien fichier, les clés suivent l'ordre de `exports`. Le fichier est remplacé via un fichier temporaire : une écriture qui échoue garde l'ancien ; elle donne un seul constat, `public-api.snap.json cannot be written (<code>)`. Un sous-chemin dont la cible n'est pas un point d'entrée de module garde son ancienne entrée. Rien n'est écrit, et les constats sont ceux d'une lecture, tant qu'un sous-chemin n'est pas construit ou ne déclare ni fichier `types` ni fichier `import`, tant que `exports` ne nomme aucun sous-chemin, ou tant que le snapshot existe et ne peut pas être lu. `PRIVATE_EXPORT` reste signalé après une écriture. Dans `checkPluginPackage`, elle ne s'exécute que si `exports` n'a aucun constat ; `checkSnapshot` n'exécute pas la vérification `exports`. Un fichier de snapshot qui existe mais ne peut pas être lu (par exemple un dossier) est signalé `cannot be read (<code>)`, pas comme manquant, avec ou sans `--write`. Fix. Construisez le paquet, puis lancez `gwen-conformance check --write` pour mettre à jour `public-api.snap.json`, ou changez l'export.

### CONFORMANCE:TEST_MOCKS_FRAMEWORK {#conformance-test-mocks-framework}

Cause. Un fichier de test appelle `mock` ou `doMock` de `vi` avec un paquet `@gwenjs/` autre que le paquet lui-même, ou `vitest.config.*` ou `vite.config.*` à la racine du paquet a une entrée `resolve.alias` ou `test.alias` dont la clé est un tel spécificateur (une chaîne, une chaîne calculée, ou une expression régulière qui commence par `@gwenjs/` ; les formes objet et tableau sont lues). Les fichiers de test sont les fichiers `*.test.*` et `*.spec.*`, les fichiers sous `tests`, `test` ou `__tests__`, et les fichiers `*.setup.*` à la racine du paquet. Fix. Utilisez le vrai paquet. Pour obtenir un moteur, démarrez-en un avec `createRealEngine` de `@gwenjs/core/testing`, et retirez l'alias.
<!-- errors-table:end CONFORMANCE -->
