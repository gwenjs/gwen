---
title: "@gwenjs/vite"
description: "Référence API pour @gwenjs/vite — plugins Vite pour les projets GWEN."
---

# @gwenjs/vite

`pnpm add -D @gwenjs/vite`

Intégration Vite pour GWEN. Fournit le plugin composite principal et des plugins de build pour la physique 2D/3D.

---

## `gwen(options?)` {#gwen-options}

Le plugin d'un jeu : il lit `gwen.config.ts`. `gwen build` et `gwen dev` l'ajoutent.

| Option | Type | Défaut | Description |
|---|---|---|---|
| `root` | `string` | `process.cwd()` | Dossier du `gwen.config.ts` dont les [plugins Vite](/fr/advanced/vite-config#plugins-vite) s'exécutent. Donnez-lui la `root` de Vite quand le dossier courant est un autre. |

Avec un jeu dans `./game` et un `vite.config.ts` au-dessus, écrivez `root: './game'` dans la config et `gwen({ root: './game' })` dans ses plugins.

Un dossier sans `gwen.config.ts` n'ajoute aucun plugin et ne lève aucune erreur. Quand ce dossier n'est pas la racine de Vite et que Vite exécuterait un plugin de la racine de Vite, le build et le serveur de dev échouent avec `VITE:PROJECT_ROOT_MISMATCH` : le message contient les deux dossiers et la ligne à écrire. Un plugin écarté par `apply`, `false` ou une promesse de rien ne compte pas. `vite preview` avertit seulement. Quand seul le dossier de la liste a un plugin qui s'exécute, le logger de Vite avertit une fois qu'il s'exécute dans ce jeu.

Le build avertit aussi d'une version hors de la plage d'un kit que le jeu a choisie lui-même, et continue.

`vite.root` de `gwen.config.ts` déplace la page, `public` et les adresses en `/…`, pas `src` ni `.gwen` : ils restent dans le dossier de `gwen.config.ts`. Un jeu qui gardait ses scènes dans `web/src/scenes` les déplace dans `src/scenes`. Voir [La racine de Vite](/fr/advanced/vite-config#vite-root).

---

## `gwenVitePlugin(options?)`

Le point d'entrée principal. Un plugin Vite composite qui configure les mises à jour sur place des acteurs et des scènes, les auto-imports, les déclarations TypeScript, le support des layouts et les helpers tween — le tout en une seule registration.

Les noms sont injectés par `gwen:transform-pipeline` dans `gwen()` comme dans `gwenVitePlugin()`, selon la liaison d'import. Les noms de layout sont un énoncé gardé par `__GWEN_DEV__`, donc les bundles de production n'en portent aucun.

```ts check
// vite.config.ts
import { defineConfig } from 'vite'
import { gwenVitePlugin } from '@gwenjs/vite'

export default defineConfig({
  plugins: [
    gwenVitePlugin({
      dts: true,
      actors: { dir: 'src/actors', hmr: true },
      optimizer: { debug: false },
    }),
  ],
})
```

### Options

| Option | Type | Défaut | Description |
|---|---|---|---|
| `autoImports` | `AutoImport[]` | `[]` | Entrées d'auto-import supplémentaires injectées dans le module virtuel. Un nom local ne cache un auto-import, de cette option ou d'un module, que là où il porte. Il reste des cas : le nom propre d'une expression de classe ou d'une expression de fonction `async` (`const A = class box {}`) peut le cacher dans tout le fichier ; la variable d'une boucle `for` sans accolades (`for (const box of list) use(box)`) peut le cacher après la boucle, jusque dans tout le fichier ; un paramètre par défaut (`(a = box())`) ne reçoit pas d'import quand le corps de la fonction déclare `box`. Mettez des accolades au corps de la boucle, renommez le local, ou importez `box` à la main. |
| `gwenDir` | `string` | `'.gwen'` | Répertoire où les fichiers générés (dts, modules virtuels) sont écrits. |
| `dts` | `boolean` | `true` | Émet les fichiers `.d.ts` (auto-imports, modules wasm). |
| `actors.dir` | `string` | `'src/actors'` | Répertoire racine analysé pour les fichiers d'acteurs. |
| `actors.hmr` | `boolean` | `true` | `false` n'injecte pas le code d'acceptation sous `dir` et ignore la réaction serveur de ce dossier. Une modification est appliquée sur place. Un fichier ajouté ou retiré recharge la page avec `VITE:HMR_FILE_LIST_CHANGED` (`packages/vite/src/types.ts:15`). |
| `layout.include` | `string[]` | — | Patterns glob des fichiers de layout à inclure. |
| `layout.disableNameInjection` | `boolean` | `false` | Quand la valeur est vraie, l'unité `gwen:layout-name` n'est pas enregistrée. |
| `prefab.disableNameInjection` | `boolean` | `false` | Quand la valeur est vraie, l'unité `gwen:prefab-name` n'est pas enregistrée. Un prefab sans nom est alors `anonymous` dans les messages d'erreur. |
| `tween` | `GwenTweenOptions` | — | Options transmises au transform tween. |
| `optimizer` | `boolean \| GwenOptimizerUserOptions` | `true` | Remonte les tableaux de requêtes et les colonnes de chunk, sauf avec `optimizer: false`. Voir plus bas. |

`gwen({ debug })` remplace `engine.debug` du `gwen.config.ts` chargé. `logger.minLevel` suit (`debug` si `true`, `warn` si `false`), sauf si la config fixe un autre niveau. Sans l'option, la config décide (`GwenPluginOptions.debug`).

`gwen:auto-imports` n'injecte que dans les fichiers du projet : ni hors du dossier du jeu (un paquet lié ; la racine Vite avec `gwenVitePlugin()` seul), ni dans le `dist` construit d'un paquet (un `dist` placé sous un dossier qui a son propre `package.json`, hors racine). `<racine>/dist` et `src/dist` gardent leurs auto-imports.

### Raisons de rechargement

Le serveur envoie cinq codes. La page lève les six autres. `gwen()` envoie les cinq codes du serveur. `gwenVitePlugin()` envoie seulement `VITE:HMR_FILE_LIST_CHANGED`. Chaque code est documenté dans [Erreurs](/fr/api/errors).

| Code | Qui |
|---|---|
| [`VITE:HMR_FILE_LIST_CHANGED`](/fr/api/errors#vite-hmr-file-list-changed) | Serveur. Un fichier ajouté à un dossier surveillé, ou retiré (`packages/vite/src/hmr/server.ts:135`). |
| [`VITE:HMR_SCENE_SET_CHANGED`](/fr/api/errors#vite-hmr-scene-set-changed) | Serveur. Les noms de scène, la scène principale ou la façon d’exporter une scène ont changé (`packages/vite/src/index.ts:462`). |
| [`VITE:HMR_MODULE_CHANGED`](/fr/api/errors#vite-hmr-module-changed) | Serveur. Un fichier sous le dossier des modules locaux. Le serveur redémarre. La page garde la raison et ne se recharge pas d'elle-même (`packages/vite/src/index.ts:488`, `packages/vite/src/hmr/runtime.ts:197`). |
| [`VITE:HMR_CONFIG_CHANGED`](/fr/api/errors#vite-hmr-config-changed) | Serveur. `gwen.config.ts` a changé. Le serveur redémarre. La page garde la raison et ne se recharge pas d'elle-même (`packages/vite/src/index.ts:478`, `packages/vite/src/hmr/runtime.ts:197`). |
| [`VITE:HMR_WASM_REBUILT`](/fr/api/errors#vite-hmr-wasm-rebuilt) | Serveur. Le binaire du cœur de dev a été réécrit (`packages/vite/src/hmr/wasm.ts:32`). |
| [`VITE:HMR_NO_BOUNDARY`](/fr/api/errors#vite-hmr-no-boundary) | Page. Aucun module n'a accepté la mise à jour (`packages/vite/src/hmr/runtime.ts:148`), ou, dans une sauvegarde que son fichier accepte, le nom écrit d'un acteur, d'un système ou d'une zone a changé, ou le nom de compteur (`actor-<n>`) d'un acteur a changé (`applyHotUpdate`). |
| [`VITE:HMR_COMPONENT_LAYOUT_CHANGED`](/fr/api/errors#vite-hmr-component-layout-changed) | Page. La disposition des champs d'un composant a changé (`packages/core/src/hmr/hot-compare-component.ts:46`, `packages/vite/src/hmr/runtime.ts:261`). |
| [`VITE:HMR_PLUGIN_IN_USE`](/fr/api/errors#vite-hmr-plugin-in-use) | Page. Un plugin qui ne nomme pas le plugin échangé requiert son service, ou une scène ou un plugin hors de lui et des plugins qui le nomment l'a lu, ou le plugin a été renommé (`packages/core/src/hmr/hot-replace-plugin.ts:112`, `packages/vite/src/hmr/runtime.ts:154`). |
| [`VITE:HMR_EXTENSION_API_MISMATCH`](/fr/api/errors#vite-hmr-extension-api-mismatch) | Page. Le nouveau plugin ne correspond plus à l'API d'extension pour laquelle un plugin qui le requiert a été écrit (`packages/core/src/hmr/hot-replace-plugin.ts:233`, `packages/vite/src/hmr/runtime.ts:158`). |
| [`VITE:HMR_PLUGIN_SWAP_FAILED`](/fr/api/errors#vite-hmr-plugin-swap-failed) | Page. Un plugin qui requiert le plugin échangé n'a pas pu être installé de nouveau (`packages/core/src/hmr/hot-replace-plugin.ts:152`, `packages/vite/src/hmr/runtime.ts:156`). |
| [`VITE:HMR_ENGINE_NOT_RUNNING`](/fr/api/errors#vite-hmr-engine-not-running) | Page. Le moteur ne tourne pas (`packages/vite/src/hmr/runtime.ts:318`). |

Vite peut aussi recharger la page de lui-même, sans code, à la suppression d'un fichier que rien n'importe. Un fichier que la page a déjà lâché (renommé, ou supprimé après la sauvegarde de celui qui l'importait) ne la recharge pas quand il est supprimé. Trois cas la rechargent encore : un fichier lâché qu'un worker exécute aussi, un fichier que seul un fichier lâché importait, et deux fichiers lâchés qui s'importent l'un l'autre.

En dev, GWEN pose `import.meta.hot.prune` dans un fichier qui appelle `defineActor`, sauf si son dossier a `hmr: false` : un callback `prune` que vous y posez est donc remplacé (Vite en garde un par module) ; `onDestroy` et `onCleanup` ne le remplacent pas, car ils s'exécutent quand une instance est détruite et non quand une sauvegarde abandonne le fichier.

### L'option `optimizer`

L'optimiseur est actif par défaut. Il garde `gwen:query-hoist` parmi les unités intégrées, et enregistre `gwen:hoist-chunk-columns` après elles (`packages/vite/src/pipeline/registry.ts:24`, `packages/vite/src/pipeline/registry.ts:27`). L'unité lit une seule fois, avant la boucle, chaque `chunk.get(Def)` d'une boucle de lignes de chunk. Voir [Remonter les lectures de colonnes](/fr/advanced/build-pipeline#hoisting-column-lookups). `optimizer: false` retire ces deux unités et aucune autre. `true` et un objet le gardent actif. L'option accepte `boolean` ou `{ debug?: boolean }`. `gwen()` accepte la même option (`GwenPluginOptions.optimizer`) : donnée, elle l'emporte en entier sur la [clé `optimizer`](/fr/advanced/vite-config#optimizer) de `gwen.config.ts`. `gwenVitePlugin()` ne lit pas ce fichier.

Avec `{ debug: true }`, l'unité journalise une ligne pour chaque boucle de lignes de chunk qu'elle inspecte et laisse telle quelle, par le logger de Vite, dans `vite dev` et dans `vite build`. La sortie ne change pas. `true` et `{ debug: false }` ne journalisent aucune ligne `skip`. Avec chacune de ces valeurs, un build de dev avertit avec [`VITE:CHUNK_LOOP_NOT_HOISTED`](/fr/api/errors#vite-chunk-loop-not-hoisted), une fois par boucle, pour une boucle de lignes laissée telle quelle qui garde un `chunk.get(Def)` à chaque ligne. Toute autre boucle reste silencieuse.

```text
[gwen:hot-path] skip src/systems/skipped.ts:8 — P5
```

La ligne contient le chemin du module relatif à la racine de Vite, la ligne de la boucle, et la première précondition qu'elle a manquée. Voir [Boucles ignorées](/fr/advanced/build-pipeline#skipped-loops).

```ts check
import { gwenVitePlugin } from '@gwenjs/vite'

gwenVitePlugin()

gwenVitePlugin({ optimizer: true })

gwenVitePlugin({ optimizer: { debug: true } })
```

---

## `gwenLibrary()` {#gwen-library}

Le plugin qui compile un kit ou un plugin quand vous publiez son paquet. Il n'a aucune option. Le build d'un jeu ne travaille jamais sur `node_modules` : le paquet livre son code compilé.

Écrivez `plugins: [gwenLibrary()]` dans le `vite.config.ts` du paquet, avec `build.lib`.

Il nomme les acteurs, les systèmes, les prefabs et les layouts, écrit les `deps` d'un acteur, garde le contexte après un `await`, hisse les tableaux de requête et [lit une seule fois les colonnes d'une boucle de lignes de chunk](/fr/advanced/build-pipeline#hoisting-column-lookups), comme le build d'un jeu. Il n'ajoute aucun auto-import : écrivez vos imports. Il coupe `build.minify`, pour que le code publié garde ses noms.

Ne publiez jamais un paquet avec `gwen()` ni `gwenVitePlugin()`. Ce sont les plugins d'un jeu : ils écrivent `true` ou `false` pour `__GWEN_DEV__`. Le paquet perdrait ses vérifications de dev, ou les garderait, dans tous les jeux. `gwenLibrary()` écrit une garde : le jeu qui installe le paquet décide.

---

## `physics3dVitePlugin(options?)`

Plugin Vite de build pour le support de la physique 3D. Le module 3D n'enregistre aucune unité d'inlining des layers. Fournit une fonctionnalité :

**Pré-baking BVH** — lorsque `bvhPrebake: true`, l'unité `physics3d:bvh-prebake` réécrit `useMeshCollider` quand son premier argument est une chaîne `.glb` relative (`./` ou `../`) ou un identifiant lié par `const` à une telle chaîne visible à l'appel (la même portée ou une portée englobante du même module ; un nom aussi déclaré avec `var`, `enum`, `namespace` ou `import name =` n'est pas suivi ; par exemple `const p = "./a.glb"` ; la déclaration reste). Les arguments deviennent `{ __bvhUrl: import.meta.env.BASE_URL + "bvh-<hash>.bin" }` suivis des autres clés du second argument, dans l'ordre. `mesh` est lu au build et n'est pas conservé. Un appel que l'unité ne sait pas lire (un spread, une clé calculée, un `mesh` non littéral, un `mesh` répété ou un chemin qui n'est ni un littéral ni une liaison `const` de chaîne) reste tel qu'écrit et n'est pas pré-calculé (`readCandidate` dans `packages/physics3d/src/transforms/bvh-prebake.ts`). L'unité réécrit aussi `preloadMeshCollider("./x.glb"[, { mesh: "<name>" }])` en l'url `import.meta.env.BASE_URL + "bvh-<hash>.bin"` ; un appel de preload avec une autre option reste tel qu'écrit. Un build émet ce fichier à la racine du dossier de sortie. Vite remplace `import.meta.env.BASE_URL` par le `base` résolu (`/game/`, une url de CDN) : avec un `base` absolu, l'url atteint donc le fichier depuis n'importe quelle page, et les deux formes donnent la même chaîne. Avec un `base` relatif (`./` ou une chaîne vide), un build écrit `./bvh-<hash>.bin`, relatif à la page, et le serveur de dev résout ce `base` en `/`. `experimental.renderBuiltUrl` ne s'applique pas à cette url. En dev, les mêmes octets sont servis en mémoire sur `GET <base><name>`. Un fichier absent ou un calcul en échec lève `PHYSICS3D:BVH_PREBAKE_FAILED`. `useConvexCollider` n'est pas réécrit.

:::tip Enregistrement automatique
Lorsque vous utilisez le module `@gwenjs/physics3d` dans `gwen.config.ts`, ce plugin est enregistré automatiquement. Vous n'avez pas besoin de l'ajouter manuellement dans la plupart des cas.
:::

### Config du module (sous-clé `vite`)

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'
import physics3d from '@gwenjs/physics3d/module'

export default defineConfig({
  modules: [
    physics3d({
      gravity: { x: 0, y: -9.81, z: 0 },
      vite: {
        bvhPrebake: true,
      },
    }),
  ],
})
```

### Utilisation manuelle

```ts check
// vite.config.ts
import { defineConfig } from 'vite'
import { gwen } from '@gwenjs/vite'
import { physics3dVitePlugin } from '@gwenjs/physics3d/module'

export default defineConfig({
  plugins: [gwen(), physics3dVitePlugin({ bvhPrebake: true })],
})
```

`gwen()` doit être dans la config Vite. Sans `gwen:transform-pipeline`, le plugin lève `PHYSICS3D:VITE_PIPELINE_MISSING`.

### Options

| Option | Type | Défaut | Description |
|---|---|---|---|
| `bvhPrebake` | `boolean` | `false` | Réécrit un chemin `.glb` relatif passé à `useMeshCollider` ou `preloadMeshCollider`. En dev, l'asset calculé est servi depuis la mémoire. |

---

## `@gwenjs/vite/scanners` {#vite-scanners}

`@gwenjs/vite/scanners` lit les fichiers du projet et renvoie des faits à leur sujet (`packages/vite/package.json:22`). Il n'importe pas Vite : une app ou un CLI peut l'appeler sans pair Vite. Le pipeline réécrit un module à la fois ; voir [Pipeline de build](/fr/advanced/build-pipeline).

```ts check
import {
  scanScenes,
  scanDefineHooks,
  scanLayoutNames,
  scanEasingNames,
  scanWasmModuleNames,
} from '@gwenjs/vite/scanners'

const root = '/path/to/project'
const scenes = scanScenes(root)
const hooks = scanDefineHooks(root)
const layouts = scanLayoutNames(root, ['src/layouts/**/*.ts'])
const easings = scanEasingNames(root)
const wasmModules = scanWasmModuleNames(root, ['src'])
```

| Fonction | Lit | Renvoie |
|---|---|---|
| `scanScenes(projectRoot, options?)` | `src/scenes/*.ts` (`packages/vite/src/scanners/index.ts:139`) | `SceneInfo[]` |
| `scanDefineHooks(root, options?)` | `src/hooks.ts`, puis `src/hooks/*.ts` par ordre de nom (`packages/vite/src/scanners/index.ts:288`) | `HookExport[]` : `{ file, name }` par liaison |
| `scanLayoutNames(root, include, options?)` | les fichiers sous le dossier de base de chaque glob `include`, le texte avant son premier `**` (`packages/vite/src/scanners/index.ts:320`) | `LayoutName[]` : `{ file, name }` par liaison `defineLayout`, triés par fichier |
| `scanEasingNames(root, options?)` | `src/**` (`packages/vite/src/scanners/index.ts:356`) | `string[]`, trié et sans doublon |
| `scanWasmModuleNames(root, dirs)` | chaque fichier `.ts`, `.tsx`, `.js` et `.jsx` sous chaque dossier de `dirs` (`packages/vite/src/scanners/index.ts:532`) | `WasmModuleScan` : `{ hits, skipped }` |

`resolveMainScene(scenes, fromConfig?)` renvoie le `mainScene` donné quand il a été découvert (`packages/vite/src/scanners/index.ts:222`), et la première scène quand `mainScene` est omis (`packages/vite/src/scanners/index.ts:224`).

- **Scènes.** Un fichier de scène exporte son résultat `defineScene` par nom ou par défaut (`export default defineScene(...)`, `export default Level`, `export { Level as default }`, `export { Level }`). Une scène nommée l’emporte sur un export par défaut du même fichier, classe par défaut comprise : une constante `defineScene` exportée, ou une classe exportée avec un `name` littéral. Le nom de scène d’un export par défaut est celui de l’appel exporté. `className` est alors la liaison importée par le module des scènes, construite à partir du nom de fichier.
- **Hooks.** Une liaison compte quand c'est `export const X = defineHooks(...)`, ou un `const X = defineHooks(...)` de premier niveau nommé dans `export { X }`. Un export par défaut n'est pas typé. `options.file` et `options.dir` remplacent les chemins par défaut, relatifs à `root`.
- **Easings.** Un nom compte quand c'est le littéral de `easing:` dans un argument objet d'un appel `useTween`. Un littéral gabarit ou un identifiant n'est pas lu.
- **Noms de modules wasm.** Un appel compte quand c'est `<objet>.loadWasmModule<T>({ name: '<littéral>' })`, ou un appel nu d'un `loadWasmModule` lié par un motif de déstructuration. Ce scanner reconnaît le nom de la méthode, pas une liaison d'import. Une fonction locale de même nom, une méthode aliasée, `.call`, `.apply` et une propriété calculée ne sont pas vus. `T` doit être un type importé par son nom. Un appel dont le nom n'est pas un littéral, sans argument de type, ou dont le type n'est pas importable (déclaré dans le même fichier, générique, en ligne ou d'espace de noms) va dans `skipped`, avec la raison `non-literal name`, `no type argument` ou `type not importable`. Un dossier `node_modules` n'est jamais parcouru. Chaque hit est `{ name, typeImport: { from, name }, file, line }` ; `from` est le specifier tel qu'écrit et `name` le nom d'export d'origine. [Noms typés](/fr/kit/custom-plugin#typed-names) montre ce que le plugin Vite en écrit.
- **Analyse stricte.** Chaque scanner analyse avec `parseModule`. Un fichier avec une erreur de syntaxe lève `VITE:TRANSFORM_PARSE_FAILED` et nomme `<fichier>:<ligne>:<colonne>`. Un fichier illisible lève le même code, avec l'erreur Node en `cause` (`packages/vite/src/scanners/read.ts:39`). Aucun fichier n'est ignoré.
- **`autoImports`.** Les appelés se reconnaissent par les liaisons d'import, jamais par le texte. Passez `options.autoImports` (type `ScanOptions`) pour reconnaître un `defineScene(...)` sans import qui repose sur un auto-import. Sans elle, seul un import explicite depuis un paquet GWEN est reconnu. Un alias et un import d'espace de noms sont reconnus. Une fonction locale de même nom, ou une fonction d'un autre paquet, ne l'est pas.
- **Pas de barrels.** Un scanner ne suit pas un ré-export (`packages/vite/src/scanners/read.ts:50`). Un fichier scanné doit importer la fonction GWEN depuis son paquet, ou compter sur `autoImports`.

## `ViteErrorCodes`

Exporté par `@gwenjs/vite`.

| Clé | Code |
|---|---|
| `SCENE_NAME_UNRESOLVED` | `VITE:SCENE_NAME_UNRESOLVED` |
| `SCENE_NAME_DUPLICATE` | `VITE:SCENE_NAME_DUPLICATE` |
| `MAIN_SCENE_UNKNOWN` | `VITE:MAIN_SCENE_UNKNOWN` |
| `WASM_MODULE_DUPLICATE` | `VITE:WASM_MODULE_DUPLICATE` |

`scanScenes` lève `VITE:SCENE_NAME_UNRESOLVED` et `VITE:SCENE_NAME_DUPLICATE`. `resolveMainScene` lève `VITE:MAIN_SCENE_UNKNOWN`. Ces trois indices sont présents quand `process.env["NODE_ENV"]` n'est pas `"production"` (`packages/vite/src/scanners/index.ts:162`, `packages/vite/src/scanners/index.ts:177`, `packages/vite/src/scanners/index.ts:216`).

## Définitions de types

### `GwenViteOptions`

```ts check
import type { AutoImport } from '@gwenjs/kit'

interface GwenTweenOptions {
  disableEasingAnalysis?: boolean
}

interface GwenViteOptions {
  autoImports?: AutoImport[]
  gwenDir?: string
  dts?: boolean
  actors?: {
    dir?: string
    hmr?: boolean
  }
  layout?: {
    include?: string[]
    disableNameInjection?: boolean
  }
  prefab?: {
    disableNameInjection?: boolean
  }
  tween?: GwenTweenOptions
  optimizer?: boolean | { debug?: boolean }
}
```

## Migration

Noms retirés de `@gwenjs/vite`. Le plugin d'avertissement sur les requêtes fait désormais partie du module physique 3D. `physics2dVitePlugin` est supprimé de `@gwenjs/physics2d`. L'unité de pré-calcul BVH et son code d'erreur sont passés au module physics3d. L'unité d'inlining des layers et l'entrée `layer-utils` sont supprimées.

| Genre | Ancien | Nouveau |
| --- | --- | --- |
| fonction | `gwenPhysics3DOptimizerPlugin` (`@gwenjs/vite`) | `gwenPhysics3DOptimizerPlugin`, importé depuis `@gwenjs/physics3d/module`. Même nom de plugin `gwen:physics3d-optimizer`, mêmes avertissements |
| type | `GwenPhysics3DOptimizerOptions` (`@gwenjs/vite`) | `GwenPhysics3DOptimizerOptions`, importé depuis `@gwenjs/physics3d/module` |
| fonction | `physics2dVitePlugin` (`@gwenjs/physics2d/module`) | Supprimé. Utilisez le module `@gwenjs/physics2d` dans `gwen.config.ts`. Il ajoute lui-même le plugin Vite, avec le même contrôle `PHYSICS2D:VITE_PIPELINE_MISSING` |
| entrée | `@gwenjs/vite/shared/layer-utils` | Supprimée. De ses deux unités, `physics:layer-inline` est supprimée sans remplacement, et le module `physics3d` enregistre `physics3d:bvh-prebake` |
| fonction | `layerInlineTransform` (`@gwenjs/vite/shared/layer-utils`) | Supprimé. Aucun remplacement. L'unité `physics:layer-inline` n'est plus enregistrée par aucun module ni exportée par `@gwenjs/physics-core` |
| fonction | `evalConstInt` (`@gwenjs/vite/shared/layer-utils`) | Supprimé. Elle était interne à `physics:layer-inline`, dans `@gwenjs/physics-core`. Pas de remplacement public |
| fonction | `createBvhPrebakeTransform` (`@gwenjs/vite/shared/layer-utils`) | Supprimé. Le module `@gwenjs/physics3d` enregistre l'unité `physics3d:bvh-prebake` quand `bvhPrebake: true` est posé dans ses options `vite` |
| code d'erreur | `VITE:BVH_PREBAKE_FAILED` | `PHYSICS3D:BVH_PREBAKE_FAILED`, mêmes causes, levé par l'unité `physics3d:bvh-prebake` |
