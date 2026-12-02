---
title: Étendre un plugin
description: Comment un plugin offre des points d'extension, comment un autre plugin l'étend, et ce que le moteur vérifie à l'installation de l'extension.
---

# Étendre un plugin

Un plugin peut être construit sur un autre plugin. Le plugin sur lequel on construit est la base. Le plugin qui s'appuie dessus est l'extension. Cette page montre le côté base, le côté extension, un exemple complet qui s'exécute sur un vrai moteur, et les erreurs possibles.

La règle que suivent les plugins officiels est la règle 7 de [CONTRIBUTING.md](https://github.com/gwenjs/gwen/blob/v1-alpha/CONTRIBUTING.md). Un plugin officiel n'est jamais l'extension d'un plugin d'un autre paquet : il utilise `requires.services` et `requires.optional`. Voir [Composer des plugins](/fr/kit/composing).

## La base {#base}

Une base est un paquet de plugin qui exporte `./extension`. Cette entrée est sa surface d'extension. Rien d'autre dans la base n'est un point d'extension. Le paquet déclare :

```json
{
  "exports": {
    ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" },
    "./module": { "types": "./dist/module.d.ts", "import": "./dist/module.js" },
    "./extension": { "types": "./dist/extension.d.ts", "import": "./dist/extension.js" }
  },
  "gwen": { "type": "plugin", "hookNamespace": "score" }
}
```

`hookNamespace` est obligatoire pour une base. Gardez `./extension` sans import depuis `./internal`, et faites atteindre l'augmentation par son fichier de déclaration, pour qu'un programme qui n'importe que `./extension` voie l'entrée du registre, la clé de service et les hooks.

| Point d'extension | La base déclare | Une extension l'utilise |
|---|---|---|
| Version | `extensionApi: { major, minor }` sur `definePlugin`, exportée en constante | un littéral dans `requires.plugins` |
| Nom du plugin | une entrée `GwenPluginRegistry` avec `extensionApi` | le `name` de l'exigence |
| Service | `provides: ['<ns>:extension']`, un type qui étend `GwenExtensionService` | `engine.inject('<ns>:extension')` |
| Hooks | `defineHooks` dans `./extension` et une augmentation de `GwenRuntimeHooks` | `engine.hooks.hook` dans `setup` |
| Registres | `createExtensionRegistry` par moteur, exposé sur le service | `register(owner, item)` et `onCleanup` |
| Types et composants | `export type` et valeurs `defineComponent` depuis `./extension` | `import type`, requêtes |

Les options ne sont pas un point d'extension. Une extension a ses propres options et n'augmente jamais celles de la base.

L'API d'extension est la version de cette surface, pas celle du paquet. Montez `major` pour tout changement incompatible de `./extension`, et `minor` pour un ajout. Montez la version du paquet de la même façon. [Créer un plugin](/fr/kit/custom-plugin) montre `definePlugin` avec `extensionApi` et `createExtensionRegistry`.

## L'extension {#extension}

Une extension est un paquet à part. Elle liste la base dans `gwen.extends`, la déclare en peer avec un intervalle semver, et fixe la version testée dans `devDependencies` :

```json
{
  "peerDependencies": { "score": "^1.0.0" },
  "devDependencies": { "score": "1.0.0" },
  "gwen": { "type": "plugin", "hookNamespace": "score-bonus", "extends": ["score"] }
}
```

La base ne va jamais dans `dependencies`. L'extension n'importe que `score/extension` : jamais la racine, `./module`, `./internal`, `./testing`, `dist/` ni `src/`. Elle n'émet que des hooks de son propre espace de noms et ne fournit que ses propres clés de service.

Dans `requires.plugins`, elle nomme la base avec une entrée objet. Écrivez les nombres en littéraux, pas avec une constante importée. La base est un peer : une constante importée correspondrait toujours à la base installée. Un littéral est figé dans le build de l'extension, et c'est lui que le moteur compare. L'entrée de registre de la base type le `major` littéral.

Une extension peut être une base à son tour, avec les mêmes règles.

## Un exemple complet {#example}

Le bloc définit une base `score` et une extension `score-bonus`, puis les installe sur le vrai moteur. Il vérifie la base absente, l'installation compatible, une extension construite pour un `minor` plus récent, le refus de retirer la base, et le retrait de l'extension.

```ts run
import assert from "node:assert/strict";
import { onCleanup } from "@gwenjs/core";
import { createExtensionRegistry, definePlugin } from "@gwenjs/kit/plugin";
import type { ExtensionRegistry } from "@gwenjs/kit/plugin";
import type { GwenExtensionService } from "@gwenjs/schema";

interface ScoreRule {
  readonly id: string;
  readonly points: number;
}

interface ScoreExtension extends GwenExtensionService {
  readonly rules: ExtensionRegistry<ScoreRule>;
  total(): number;
}

declare module "@gwenjs/schema" {
  interface GwenProvides {
    "score:extension": ScoreExtension;
  }
  interface GwenPluginRegistry {
    score: { readonly extensionApi: { readonly major: 1; readonly minor: 0 } };
  }
}

const SCORE_EXTENSION_API = { major: 1, minor: 0 } as const;

const Score = definePlugin(
  { provides: ["score:extension"], extensionApi: SCORE_EXTENSION_API },
  () => ({
    name: "score",
    setup(engine) {
      const rules = createExtensionRegistry<ScoreRule>({ name: "score.rules" });
      engine.provide("score:extension", {
        extensionApi: SCORE_EXTENSION_API,
        get registrations() {
          return rules.size;
        },
        rules,
        total() {
          let sum = 0;
          rules.forEach((rule) => {
            sum += rule.points;
          });
          return sum;
        },
      });
    },
  }),
);

const ScoreBonus = definePlugin(() => ({
  name: "score-bonus",
  requires: { plugins: [{ name: "score", extensionApi: { major: 1, minor: 0 } }] },
  setup(engine) {
    const score = engine.inject("score:extension");
    onCleanup(score.rules.register("score-bonus", { id: "bonus", points: 10 }));
  },
}));

await assert.rejects(engine.use(ScoreBonus()), { code: "CORE:PLUGIN_DEPENDENCY_MISSING" });

await engine.use(Score());
await engine.use(ScoreBonus());
const score = engine.inject("score:extension");
assert.equal(score.total(), 10);
assert.equal(score.registrations, 1);

await assert.rejects(engine.unuse("score"), { code: "CORE:PLUGIN_IN_USE", dependents: ["score-bonus"] });

const ScoreNewer = definePlugin(() => ({
  name: "score-newer",
  requires: { plugins: [{ name: "score", extensionApi: { major: 1, minor: 1 } }] },
  setup() {},
}));
await assert.rejects(engine.use(ScoreNewer()), { code: "CORE:PLUGIN_EXTENSION_API_MISMATCH" });

await engine.unuse("score-bonus");
assert.equal(score.registrations, 0);
await engine.unuse("score");
```

`engine.use` vérifie les exigences avant d'exécuter `setup`. Une installation rejetée ne laisse rien : ni `setup`, ni hook, ni service, ni entrée sur `engine.errors`.

## Ce que vérifie le moteur {#checks}

1. Une base non installée rejette [`CORE:PLUGIN_DEPENDENCY_MISSING`](/fr/api/errors#core-plugin-dependency-missing) avec `{ kind: "plugin", name }` dans `missing`.
2. Une entrée objet est compatible quand la base déclare un `extensionApi` de même `major` et d'un `minor` supérieur ou égal à celui demandé. Sinon `engine.use` rejette [`CORE:PLUGIN_EXTENSION_API_MISMATCH`](/fr/api/errors#core-plugin-extension-api-mismatch). `mismatches` liste chaque base avec la version demandée et la version réelle, et `actual` vaut `null` quand la base n'en déclare aucune. Une entrée chaîne ne vérifie aucune version.
3. `engine.unuse(base)` alors qu'une extension est installée rejette [`CORE:PLUGIN_IN_USE`](/fr/api/errors#core-plugin-in-use) avec les extensions dans `dependents`. Retirer l'extension laisse la base en marche.
4. `engine.stop()` démonte une extension avant sa base : l'extension d'une extension part en premier.

À la construction, le build lit les données de `kit.addPlugin` et ne charge aucun code de plugin. La déclaration de la base porte un `name` égal au nom du plugin. La déclaration de l'extension porte `requires.plugins`, égal à celui du plugin. Avec les deux, un module qui liste une extension avant sa base échoue avec [`APP:PLUGIN_REQUIREMENT_ORDER`](/fr/api/errors#app-plugin-requirement-order), et celui qui la liste sans sa base échoue avec [`APP:PLUGIN_REQUIREMENT_MISSING`](/fr/api/errors#app-plugin-requirement-missing). Sans elles, le build ne vérifie rien : une déclaration d'extension sans `requires.plugins` ne donne aucune erreur, et une déclaration de base sans `name` ne satisfait rien. Le build ne vérifie pas l'API d'extension : `engine.use` le fait. Voir [Prérequis d'une déclaration](/fr/kit/custom-module#prerequis-d-une-declaration) dans [Créer un module personnalisé](/fr/kit/custom-module).

En développement, remplacer une base réinstalle les extensions qui la nomment. Voir « Rechargement à chaud en dev » dans [Créer un plugin](/fr/kit/custom-plugin).

## Vérifier une extension {#conformance}

`gwen-conformance` accepte une extension correcte. Il signale un import profond, un import interne, un import de la racine de la base dans `src`, une base absente de `peerDependencies` ou sans intervalle, et un plugin officiel qui liste une base dans `gwen.extends`. Les lignes d'exécution installent la base d'abord et prouvent le retrait. Voir [Extensions](/fr/kit/plugin-conformance#extensions).

## Une extension réelle {#real}

`@gwenjs/renderer-html` est une base. Son guide [Extending renderer-html](https://gwenjs.github.io/renderer-html/fr/guide/extending) liste ses points d'extension et montre `gwen-html-fx`, une extension qu'un test de ce dépôt compile et exécute.
