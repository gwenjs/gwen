---
title: Créer un module personnalisé
description: Apprenez à créer et utiliser des modules GWEN pour la configuration à la compilation.
---

# Créer un module personnalisé

Un **module** est une extension à la compilation définie en utilisant `defineGwenModule()` depuis `@gwenjs/kit/module`. Tandis que les plugins gèrent le comportement runtime, les modules configurent votre projet GWEN pendant le processus de compilation (`gwen dev`, `gwen build`, `gwen prepare`).

## Les bases

Ne mettez aucun effet de bord au premier niveau d'un fichier de module : le build peut exécuter ce fichier plus d'une fois. Faites le travail dans `setup`.

### Module minimal

Le module le plus simple fournit juste des métadonnées :

```ts
import { defineGwenModule } from '@gwenjs/kit/module'

export default defineGwenModule({
  meta: {
    name: '@my-scope/my-module',
    configKey: 'myModule',
    version: '1.0.0',
  },
  setup(options, gwen) {
    // Module setup runs during build
    console.log('Building with options:', options)
  },
})
```

### Déclarer le build du cœur

Un module qui a besoin d'un build précis du cœur le nomme dans `meta.coreBuild` :

```ts
export default defineGwenModule({
  meta: {
    name: '@my-scope/my-physics',
    coreBuild: { id: 'physics2d' },
  },
  setup() {},
})
```

`id` est une chaîne non vide. Le champ est facultatif : sans lui, le module a besoin du build sans physique. Rien ne lit ce champ pour l'instant ; il déclare seulement le besoin. Un `coreBuild` sans `id` en chaîne non vide lève `KIT:MODULE_INVALID` avec `meta.coreBuild.id` dans `fields`.

### Module avec enregistrement de plugin

La plupart des modules enregistrent un ou plusieurs plugins runtime :

```ts
import { defineGwenModule } from '@gwenjs/kit/module'
import { definePlugin } from '@gwenjs/kit/plugin'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    myService: { greet(): string }
  }
}

export const MyPlugin = definePlugin({ provides: ['myService'] }, () => ({
  name: 'my-plugin',
  setup(engine) {
    engine.provide('myService', {
      greet: () => 'Hello from plugin!',
    })
  },
}))

export default defineGwenModule({
  meta: { name: '@my-scope/my-module', configKey: 'myModule' },
  setup(options, gwen) {
    gwen.addPlugin({ src: "@my-scope/my-module", export: "MyPlugin" })
  },
})
```

### Module avec options

`defineGwenModule<Options>` déclare le type des options, une seule fois. L'utilisateur les passe dans l'appel du module ; aucune interface de config n'est augmentée.

```ts
interface MyModuleOptions {
  debug?: boolean
  apiUrl?: string
}

export default defineGwenModule<MyModuleOptions>({
  meta: {
    name: '@my-scope/my-module',
    configKey: 'myModule',
  },
  defaults: {
    debug: false,
    apiUrl: 'https://api.example.com',
  },
  setup(options, gwen) {
    console.log(`Debug mode: ${options.debug}`)
    console.log(`API URL: ${options.apiUrl}`)
  },
})
```

Importez le module et appelez-le dans `gwen.config.ts` :

```ts
import { defineConfig } from '@gwenjs/app'
import myModule from '@my-scope/my-module/module'

export default defineConfig({
  modules: [myModule({ debug: true, apiUrl: 'https://dev.api.example.com' })],
})
```

## Module local (auto-découverte)

Pour les modules spécifiques au projet, déposez un fichier dans `src/modules/`. GWEN découvre tous les fichiers `.ts` (et `*/index.ts` à un niveau de profondeur) et les charge automatiquement — aucune entrée dans `gwen.config.ts` n'est requise.

### Module local minimal

```ts
// src/modules/score.ts
import { defineGwenModule } from '@gwenjs/kit/module'
import { definePlugin } from '@gwenjs/kit/plugin'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    score: { get(): number; add(n: number): void; reset(): void }
  }
}

export const ScorePlugin = definePlugin(
  { provides: ['score'], options: { defaults: { maxScore: 999 } } },
  (opts) => ({
    name: 'score',
    setup(engine) {
      let score = 0
      engine.provide('score', {
        get: () => score,
        add: (n: number) => { score = Math.min(score + n, opts.maxScore ?? 999) },
        reset: () => { score = 0 },
      })
    },
  }),
)

export default defineGwenModule({
  meta: { name: 'local:score', configKey: 'score' },
  defaults: { maxScore: 999 },
  setup(options, gwen) {
    gwen.addPlugin({ src: "./src/modules/score", export: "ScorePlugin", options })
  },
})
```

Déposez ce fichier et le module est actif. Aucune modification de `gwen.config.ts` n'est nécessaire.

Un `src` qui commence par `./` ou `../` est lu depuis la racine du jeu. Il n'est pas lu depuis le dossier du fichier qui l'écrit, ni depuis le dossier de la commande. Un module d'un paquet écrit plutôt le nom de son paquet, comme `my-kit/plugin`. Quand aucun fichier n'est là, le build et le serveur de dev s'arrêtent avec `VITE:PLUGIN_FILE_NOT_FOUND` ([Erreurs](/fr/api/errors#vite-plugin-file-not-found)).

### Inférence du nom

`defineGwenModule()` exige `meta.name`. Un appel sans `meta.name` lève `KIT:MODULE_INVALID` avec `fields` `["meta.name"]`.

Un fichier local qui exporte un objet simple, et non le résultat de `defineGwenModule()`, reçoit quand même un nom inféré quand `meta.name` est absent ou `""` :

| Fichier | Nom inféré |
|---|---|
| `src/modules/score.ts` | `local:score` |
| `src/modules/score/index.ts` | `local:score` |
| `meta: { name: 'my-score' }` explicite | `my-score` (la valeur déclarée l'emporte) |

### Recevoir des options de `gwen.config.ts`

Un module local n'est pas importé : il n'a pas d'appel. Définissez `meta.configKey` pour recevoir des options depuis la clé de premier niveau correspondante. `defineGwenModule<ScoreOptions>` déclare le type de ces options ; aucune interface de config n'est augmentée :

```ts
// src/modules/score.ts
import { defineGwenModule } from '@gwenjs/kit/module'
import { definePlugin } from '@gwenjs/kit/plugin'

interface ScoreOptions {
  initialScore?: number
  maxScore?: number
}

declare module '@gwenjs/schema' {
  interface GwenProvides {
    score: { get(): number; add(n: number): void; reset(): void }
  }
}

const scoreDefaults: ScoreOptions = { maxScore: 999 }

export const ScorePlugin = definePlugin(
  { provides: ['score'], options: { defaults: scoreDefaults } },
  (opts) => ({
    name: 'score',
    setup(engine) {
      let score = opts.initialScore ?? 0
      engine.provide('score', {
        get: () => score,
        add: (n: number) => { score = Math.min(score + n, opts.maxScore ?? 999) },
        reset: () => { score = opts.initialScore ?? 0 },
      })
    },
  }),
)

export default defineGwenModule<ScoreOptions>({
  meta: { name: 'local:score', configKey: 'score' },
  defaults: { initialScore: 0, maxScore: 999 },
  setup(options, gwen) {
    gwen.addPlugin({ src: "./src/modules/score", export: "ScorePlugin", options })
  },
})
```

Les modules locaux sont auto-découverts — aucune entrée `modules:` n'est nécessaire. Seule la clé d'options apparaît dans `gwen.config.ts` :

```ts
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  score: { initialScore: 0, maxScore: 9999 },
})
```

::: warning `defineConfig` ne type pas la clé d'un module local
Aucune interface de config n'est augmentée, donc `defineConfig` ne connaît pas la clé `score` : TypeScript signale `TS2353` (`'score' does not exist in type 'GwenUserConfig'`) sur ce littéral. Le module lit et valide la section à l'exécution, avec `defaults` et `validate`. Pour des options typées dans l'appel, publiez le module dans un paquet et importez-le depuis `<paquet>/module`.
:::

::: tip Augmenter `GwenProvides` pour un module local
Pour `GwenProvides`, augmentez `@gwenjs/schema`, pas `@gwenjs/app`. Ajoutez `@gwenjs/schema` aux dépendances de votre projet pour qu'il soit résolu depuis votre projet ; l'augmentation `declare module "@gwenjs/schema"` fonctionne alors sans commentaire de suppression.
:::

`defaults` est fusionné sous la section de `gwen.config.ts`. `validate?` lit cette section fusionnée et retourne `GwenConfigIssue[]`. Le `path` de chaque issue est relatif à la section. Une liste vide l'accepte (`packages/schema/src/module.ts:293-300`).

### Support des sous-répertoires

```
src/modules/
├── score.ts              # → local:score
└── hud/
    └── index.ts          # → local:hud
```

::: warning Un seul niveau
`src/modules/hud/index.ts` ✅ — `src/modules/ui/hud/index.ts` ❌. Seul un niveau d'imbrication est supporté.
:::

### Rechargement à chaud en dev

Un changement, un ajout ou un retrait sous `src/modules/` envoie `VITE:HMR_MODULE_CHANGED` (`packages/vite/src/index.ts:488`). Un changement de `gwen.config.ts` envoie `VITE:HMR_CONFIG_CHANGED` (`packages/vite/src/index.ts:478`). Le serveur de dev redémarre et la page ne se recharge pas d'elle-même (`packages/vite/src/hmr/runtime.ts:197`). Les modules d'un paquet npm, sous `node_modules`, ne sont pas surveillés (`packages/vite/src/index.ts:486`). Un import de `gwen.config.ts` est relu au redémarrage et n'est pas surveillé (`packages/vite/src/index.ts:477`, `packages/vite/src/index.ts:287`).

## API à la compilation (GwenKit)

Le paramètre `gwen` passé à `setup()` est l'API à la compilation. Utilisez-le pour configurer les plugins, les auto-imports et les extensions Vite.

### Ajouter des plugins

Enregistrez les plugins runtime à charger :

```ts
gwen.addPlugin({ src: "@my-scope/my-module", export: "MyPlugin" })
```

`addPlugin` ne prend que des déclarations. `options` doit être sérialisable en JSON. Une instance, une fabrique, des options non sérialisables ou un `requires` / `provides` mal formé lèvent `APP:PLUGIN_NOT_DECLARATIVE`. Migration : `kit.addPlugin({ src: "<pkg>", export: "<Factory>", options })`.

### Prérequis d'une déclaration

Une déclaration peut porter `name`, `requires` et `provides`. Ce sont des données, lues à la compilation. Gardez-les égaux au `name`, au `requires` et au `provides` du plugin que la déclaration construit.

```ts
gwen.addPlugin({
  src: "@my-scope/my-camera",
  export: "MyCameraPlugin",
  requires: { plugins: ["camera-core"], optional: ["audio:mixer"] },
})
```

Quand tous les modules ont exécuté leur `setup`, le build parcourt les déclarations dans l'ordre d'installation :

- Un nom de `requires.plugins` qui est un fournisseur du framework (`camera-core`) voit sa déclaration insérée juste avant la première déclaration qui le requiert. Un nombre quelconque de consommateurs partage une seule insertion.
- Un fournisseur que vous avez déclaré plus tôt est gardé avec vos options. Un fournisseur déclaré plus tard échoue avec `APP:PLUGIN_REQUIREMENT_ORDER`.
- Une clé de `requires.services` doit être fournie par le moteur, par `gwen:viewports` ou `gwen:screen`, par un plugin de config, par le `provides` d'une déclaration antérieure, ou par un fournisseur du framework. Sinon le build échoue avec `APP:SERVICE_PROVIDER_MISSING`. Une clé de moteur `dev` ne compte que pour une déclaration `devOnly`, et un fournisseur `devOnly` ne satisfait qu'une déclaration `devOnly`.
- `requires.optional` n'insère jamais de fournisseur et ne fait jamais échouer le build.
- Un nom de `requires.plugins` doit être installé avant la déclaration : par un plugin de bootstrap, un plugin de config, une déclaration antérieure dont le `name` lui est égal, ou un fournisseur du framework (premier point). Une déclaration placée plus tard échoue avec `APP:PLUGIN_REQUIREMENT_ORDER`. Un nom sans installeur échoue avec `APP:PLUGIN_REQUIREMENT_MISSING`. Une déclaration sans `name` ne satisfait aucun autre nom de plugin. Une déclaration `devOnly` ne satisfait qu'un consommateur `devOnly`.
- Une entrée de `requires.plugins` donnée sous la forme `{ name, extensionApi }` compte par `name`. Le build ne vérifie que la forme de `extensionApi` : `engine.use()` vérifie la compatibilité à l'exécution.

L'entrée générée importe un fournisseur inséré par son nom de paquet, par exemple `@gwenjs/camera-core`. Le build résout cet import depuis `@gwenjs/app`, pas depuis la racine du projet : le projet n'a pas à l'installer. C'est vrai même si la racine du projet contient une autre copie de ce paquet : l'entrée importe le `src` d'un fournisseur du framework depuis la copie dont dépend `@gwenjs/app`. Les fournisseurs du framework n'ajoutent rien au bundle du navigateur tant qu'aucune déclaration n'en requiert un.

### Plugins réservés au dev

Une déclaration avec `devOnly: true` ne s'installe que si `__GWEN_DEV__` vaut true : dans `vite dev` et dans `vite build --mode development`. Un build de production n'en contient aucun chunk.

```ts
gwen.addPlugin({ src: "@my-scope/my-inspector", export: "InspectorPlugin", devOnly: true })
```

- L'entrée générée la charge avec un `import()` dynamique, à sa place dans l'ordre d'installation.
- Une déclaration `devOnly` peut requérir `introspection`, un service que le moteur ne fournit qu'en dev.
- Une déclaration sans `devOnly` n'est pas satisfaite par une déclaration `devOnly` : elle est vérifiée comme si celle-ci était absente, donc un prérequis non satisfait échoue avec les codes habituels, comme `APP:PLUGIN_REQUIREMENT_MISSING` ou `APP:SERVICE_PROVIDER_MISSING`.
- `devOnly` vaut `true` ou est absent. Toute autre valeur lève `APP:PLUGIN_NOT_DECLARATIVE`.
- Une modification du module du plugin recharge la page en dev, avec la raison `VITE:HMR_NO_BOUNDARY` : un plugin `devOnly` n'est pas remplacé sur place.
- Un fournisseur du framework que seule une déclaration `devOnly` requiert reste installé en production.

### Auto-imports

Enregistrez les composables et utilitaires qui s'auto-importent dans le code du jeu sans déclarations d'importation explicites :

```ts
gwen.addAutoImports([
  { name: 'useMyService', from: '@my-scope/my-module' },
  { name: 'MyHelper', from: '@my-scope/my-module', as: 'Helper' },
])
```

Dans le code du jeu, `useMyService` est disponible sans import :

```ts
// Aucun import nécessaire !
import { defineSystem, onUpdate } from '@gwenjs/core/system'

export const MySystem = defineSystem(function MySystem() {
  const service = useMyService()

  onUpdate(() => { /* ... */ })
})
```

### Extensions Vite

Étendez la configuration de compilation Vite :

```ts
gwen.extendViteConfig((config) => ({
  resolve: {
    alias: {
      '~assets': '/src/assets',
    },
  },
}))
```

Ajouter un plugin Vite :

```ts
gwen.addVitePlugin({
  name: 'my-vite-plugin',
  transform(code) {
    return code.replace(/MY_CONSTANT/g, '"replaced"')
  },
})
```

`addVitePlugin` prend un plugin Vite : un objet avec un `name` non vide. Une liste, une promesse, `false` ou toute autre valeur fait échouer le build avec `KIT:VITE_PLUGIN_INVALID`, et le message nomme votre module. Appelez-la une fois par plugin, ou écrivez `gwen.extendViteConfig(() => ({ plugins: [first(), second()] }))`.

Les plugins des modules viennent après ceux de GWEN et avant les `vite.plugins` du jeu (voir [Ordre](/fr/advanced/vite-config#order)). Vite trie ensuite toute la liste selon `enforce` : `'pre'`, puis sans valeur, puis `'post'`. `setup` peut s'exécuter plusieurs fois dans une commande, et seuls les plugins de la dernière exécution servent.

Pour réécrire des fichiers source au build, voir [Transformations de source](/fr/kit/source-transforms).

Les services et les hooks sont typés par fusion de déclaration statique dans le source du paquet (comme le fait `packages/physics2d/src/augment.ts`), et non générés par le module.

## Exemple du monde réel : Module de score

Voici un module complet qui fournit un système de suivi des scores :

```ts
import { defineGwenModule } from '@gwenjs/kit/module'
import { definePlugin } from '@gwenjs/kit/plugin'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    score: {
      get(): number
      add(amount: number): void
      set(value: number): void
      reset(): void
    }
  }
}

interface ScoreModuleOptions {
  initialScore?: number
  maxScore?: number
}

// Runtime plugin
const scoreDefaults: ScoreModuleOptions = { initialScore: 0, maxScore: 999999 }

export const ScorePlugin = definePlugin(
  { provides: ['score'], options: { defaults: scoreDefaults } },
  (opts) => ({
    name: 'score',
    setup(engine) {
      let score = opts.initialScore ?? 0
      const maxScore = opts.maxScore ?? 999999

      engine.provide('score', {
        get: () => score,
        add: (amount: number) => {
          score = Math.min(score + amount, maxScore)
        },
        set: (value: number) => {
          score = Math.max(0, Math.min(value, maxScore))
        },
        reset: () => {
          score = opts.initialScore ?? 0
        },
      })
    },
  }),
)

// Build-time module
export default defineGwenModule<ScoreModuleOptions>({
  meta: {
    name: '@my-scope/score',
    configKey: 'score',
  },
  defaults: {
    initialScore: 0,
    maxScore: 999999,
  },
  setup(options, gwen) {
    gwen.addPlugin({ src: "@my-scope/score", export: "ScorePlugin", options })

    gwen.addAutoImports([
      { name: 'useScore', from: '@my-scope/score' },
    ])
  },
})
```

Utilisez le système de score dans un système de jeu :

```ts
import { defineSystem, useService, onUpdate } from '@gwenjs/core/system'

export const ScoreDisplaySystem = defineSystem(function ScoreDisplaySystem() {
  const scoreService = useService('score')

  onUpdate(() => {
    const currentScore = scoreService.get()
    // Render score on screen
  })
})

// Or use auto-import
export const RewardSystem = defineSystem(function RewardSystem() {
  const score = useScore()

  onUpdate(() => {
    if (playerCollectedCoin) {
      score.add(10)
    }
  })
})
```

## Hooks de compilation

Les modules peuvent s'abonner aux événements à la compilation :

```ts
gwen.hook('build:before', () => {
  console.log('Build starting...')
})

gwen.hook('module:before', (mod) => {
  console.log(`Setting up module: ${mod.meta.name}`)
})

gwen.hook('module:done', (mod) => {
  console.log(`Finished module: ${mod.meta.name}`)
})

gwen.hook('build:done', () => {
  console.log('Build complete!')
})
```

## Module dans le projet

Enregistrez le module dans `gwen.config.ts`. Un paquet de module npm doit exporter `./module` (`defineGwenModule`). GWEN charge cette entrée.

```ts
import { defineConfig } from '@gwenjs/app'
import score from '@my-scope/score/module'

export default defineConfig({
  modules: [score({ initialScore: 0, maxScore: 9999 })],
})
```

## Un kit lié en TypeScript

Un kit lié peut écrire en `.ts`, dans son entrée et dans ce qu'il `import()` : un import sans extension, `./x.js` pour `x.ts`, un enum, un namespace, une propriété de paramètre. Quand le jeu ne liste pas le kit, écrivez `import`, jamais `require`, et importez un type avec `import type`. Mettez `"type": "module"` dans le `package.json` du jeu et du kit, sinon Node affiche `MODULE_TYPELESS_PACKAGE_JSON`. Dans `validate` et `features`, attrapez la promesse d'un `import()`, ou chargez dans `setup`. Un kit apporté par un autre n'est relu qu'après un redémarrage de `gwen dev`.

## Apporter d'autres modules

`modules(options)` liste les modules que le vôtre apporte, par nom d'emplacement. Elle ne fait que renvoyer des données : elle ne doit rien modifier.

**platformer.ts**
```ts check
import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";
import physics2d from "@gwenjs/physics2d/module";

export default defineGwenModule({
  meta: { name: "@me/platformer" },
  defaults: { gravity: 981 },
  modules: (options) => ({
    physics2d: physics2d({ gravity: { x: 0, y: options.gravity } }),
    camera: optionalModule(
      async () => (await import("@gwenjs/camera-core/module")).default(),
      { package: "@gwenjs/camera-core" },
    ),
  }),
  setup() {},
});
```

Un jeu change un emplacement avec la clé `modules` de l'appel. Il donne des options, un autre module, ou `false` sur un emplacement optionnel. `package` nomme le paquet que `load` importe. Quand le jeu ne l'a pas, le build échoue et donne la ligne qui coupe l'emplacement.

**game.ts**
```ts check
import platformer from "./platformer";

export const tuned = platformer({
  gravity: 900,
  modules: { physics2d: { pixelsPerMeter: 50 }, camera: false },
});
```

- Un nom d'emplacement est public : le renommer casse des jeux.
- Un emplacement peut valoir `false` ou `undefined` (`audio: options.sound && audio()`) : votre module ne l'apporte pas cette fois. Seul `optionalModule` permet à un jeu d'écrire `false`.
- Un paquet reste optionnel seulement si `import()` est le seul moyen pour votre module de l'atteindre.
- Ne donnez pas de types explicites à `defineGwenModule` : les emplacements sont déduits, et avec des types explicites `modules` est une erreur de type.
- Aucune option ne peut s'appeler `modules`.

Les modules apportés s'exécutent avant le vôtre. Le jeu l'emporte sur votre module, qui l'emporte sur les valeurs par défaut. `false` retire le module pour votre module seulement.

Deux modules en désaccord, aucun au-dessus de l'autre, font échouer le build : le message donne la ligne à écrire dans votre config. Une liste est remplacée, jamais fusionnée : le build avertit et nomme les éléments perdus.

## Entrées de contrat {#contract-entries}

Un paquet qui dessine n'a pas à nommer un renderer. Il importe une entrée de contrat, `#gwen/<entry>`, et le build lie cette entrée au module du projet qui l'implémente. Les entrées sont les clés de `GwenContractEntries` (`visual`, `hud`, `backdrop`).

Un module dit ce qu'il implémente avec `implements` : nom de l'entrée vers le fichier qui l'exporte.

```ts
export default defineGwenModule({
  meta: { name: "@my-scope/renderer-html" },
  implements: { visual: "@my-scope/renderer-html/visual" },
  setup() {},
})
```

Le fichier est un spécificateur de paquet, ou un chemin depuis la racine du projet (`/src/draw/visual.ts`). C'est une donnée : le build la lit sans exécuter `setup`. Une entrée du noyau (`#gwen/system`, `#gwen/actor`, …) reste celle du noyau : un module ne peut pas la prendre.

Un paquet qui importe `#gwen/visual` liste un paquet `@gwenjs/*` dans ses `dependencies`, `peerDependencies` ou `devDependencies`. Le build serveur et Vitest l'incluent alors dans leur bundle, et l'entrée s'y résout aussi.

Quand deux modules implémentent la même entrée, `contracts` dans `gwen.config.ts` en choisit un par son `meta.name` :

```ts
import { defineConfig } from '@gwenjs/app'
import rendererHtml from '@my-scope/renderer-html/module'
import rendererThree from '@my-scope/renderer-three/module'

export default defineConfig({
  modules: [rendererHtml(), rendererThree()],
  contracts: { visual: "@my-scope/renderer-three" },
})
```

Le choix n'est demandé que si quelque chose importe l'entrée : un fichier du jeu, ou un paquet. Sans import, le jeu se construit, est servi et tourne. Avec un import, celui-ci échoue avec `APP:CONFIG_INVALID`, au build, dans le serveur de développement et sous Vitest :

```
Invalid gwen.config (/my-game/gwen.config.ts):
"contracts.visual" expected one module, chosen in gwen.config.ts: contracts: { visual: "@my-scope/renderer-html" }, received "@my-scope/renderer-html" and "@my-scope/renderer-three", which both implement "#gwen/visual", imported by src/scenes/menu.ts
```

Ajoutez à la config la ligne que donne le message. Un import de type seul ne demande rien, et une suite Vitest qui simule l'entrée passe sans choix.

Au chargement de la config, le même code refuse un choix qui ne nomme aucun module implémentant l'entrée, sur `contracts.<entry>`, et un `implements` faux, sur `<module>.implements`. Quand aucun module n'implémente une entrée qu'un fichier importe, le build échoue : l'import ne se résout pas. `gwenVitePlugin()` seul ne lit aucune config et ne lie aucune entrée de contrat : utilisez `gwen()`.

## Résumé de l'API

### defineGwenModule

Créez un module à la compilation :

```ts
export default defineGwenModule<Options>({
  meta: {
    name: string      // obligatoire pour defineGwenModule(). Un fichier local simple sans meta.name reçoit local:<file>
    configKey?: string
    version?: string
  }
  implements?: GwenImplements // nom d'entrée de contrat vers fichier, voir Entrées de contrat
  defaults?: DeepPartial<Options>
  modules?(options: Options): GwenBroughtModules | Promise<GwenBroughtModules> // pas avec un <Options> explicite, voir Apporter d'autres modules
  validate?(options: Options): readonly GwenConfigIssue[]
  setup(options: Options, gwen: GwenKit): void | Promise<void>
})
```

### Validation

`defineGwenModule()` lève `KIT:MODULE_INVALID` (`GwenModuleDefinitionError`) quand un champ est invalide. `fields` nomme chaque chemin en échec : `meta`, `meta.name`, `meta.configKey`, `meta.version`, `defaults`, `defaults.modules`, `modules`, `setup`, `validate`. `meta.name` est obligatoire et peut contenir `:`. L'omettre lève `fields` `["meta.name"]`. C'est un changement cassant par rapport aux versions précédentes, où une définition sans nom se chargeait. Un fichier local qui exporte un objet simple sans `meta.name` (ou avec `meta.name: ""`) reçoit quand même son nom inféré `local:<file>`. Un appel `defineGwenModule(...)` sans `meta.name` lève `KIT:MODULE_INVALID`.

### Méthodes GwenKit

| Méthode | But |
|---------|-----|
| `addPlugin(declaration)` | Déclarez un plugin runtime : { src, export?, name?, options?, requires?, provides?, devOnly? } |
| `addAutoImports(imports)` | Déclarez les utilitaires auto-importés |
| `addVitePlugin(plugin)` | Ajoutez un plugin Vite à la compilation |
| `addSourceTransform(transform)` | Enregistre une transformation de build nommée `<namespace>:<transform>` |
| `constantCalls` (champ du module) | Vérifier les données constantes d’un appel à la construction, voir [Appels à données constantes](/fr/kit/constant-calls) |
| `extendViteConfig(extender)` | Étendez la configuration Vite |
| `hook(event, fn)` | S'abonner aux événements à la compilation |
| `options` (propriété) | Accédez aux options de configuration résolues |

Voir [Transformations de source](/fr/kit/source-transforms) pour `addSourceTransform`.

### AutoImport

```ts
interface AutoImport {
  name: string          // Export name from the module
  from: string          // NPM package or path
  as?: string           // Override name in auto-import
}
```
