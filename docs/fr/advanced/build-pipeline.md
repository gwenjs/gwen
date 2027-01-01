---
title: Pipeline de build
description: Comment GWEN réécrit votre source au build, quels appels il reconnaît et les erreurs qu'il peut lever.
---

# Pipeline de build

`@gwenjs/vite` réécrit le source de votre jeu avant que Vite ne le bundle. Il injecte des noms lisibles, enveloppe les `await` dans les callbacks de contexte et remonte les tableaux de requêtes. Il lit aussi une seule fois les colonnes d'une boucle de lignes de chunk. [`optimizer: false`](/fr/advanced/vite-config#optimizer) désactive ces deux remontées. Vous écrivez du code GWEN ordinaire. Le pipeline fait le reste.

## Fonctionnement

- **Une seule analyse par module.** Le plugin `gwen:transform-pipeline` analyse chaque module script une fois (`packages/vite/src/pipeline/transform-pipeline.ts:332`). Chaque unité lit ce même programme.
- **Des unités pures.** Une unité lit le programme et renvoie une liste d'éditions. Elle n'écrit jamais le fichier et ne ré-analyse jamais (`packages/vite/src/pipeline/transform-pipeline.ts:383-391`).
- **Éditions appliquées ensemble.** Le pipeline rassemble les éditions de toutes les unités, puis les applique en une seule étape (`packages/vite/src/pipeline/transform-pipeline.ts:446`). Deux éditions sur la même plage lèvent `VITE:TRANSFORM_EDIT_CONFLICT`.
- **S'exécute en premier.** Le plugin utilise `enforce: "pre"` (`packages/vite/src/pipeline/transform-pipeline.ts:308`) : les unités voient votre source avant les autres plugins.
- **Serve égale build.** Le hook `transform` exécute les mêmes unités dans `vite dev` et `vite build`. Seuls les fichiers d'assets émis diffèrent : ils n'existent qu'au build (`packages/vite/src/pipeline/transform-pipeline.ts:352-356`).
- **Aucun module ignoré.** Un module qui ne peut pas être analysé fait échouer le build avec `VITE:TRANSFORM_PARSE_FAILED` (`packages/vite/src/pipeline/parse.ts:69`).

## Unités

`BUILT_IN_UNITS` liste les unités intégrées, dans l'ordre d'application (`packages/vite/src/pipeline/registry.ts:13`). Elles s'exécutent quelle que soit la config, sauf `gwen:query-hoist` : [`optimizer: false`](/fr/advanced/vite-config#optimizer) la retire.

| Unité | Rôle |
|---|---|
| `gwen:async-context` | Enveloppe chaque `await`, `for await` et `await using` d'un handler async de `onEnter`, `onExit`, `onPreload` ou `withAsyncContext`. Le `self.onEnter` typé d'une factory de scène compte comme `onEnter`. |
| `gwen:system-name` | Insère le nom de la variable dans `const Name = defineSystem(setup)`. |
| `gwen:actor-name` | Insère le nom de la variable dans une déclaration `defineActor`. `export default defineActor(…)` reçoit le nom du fichier et un hash court du chemin du fichier depuis la racine du projet (`hero-k3f9`), le même en dev et en release : un fichier déplacé ou renommé renomme son acteur. Un export par défaut, et un appel sous `satisfies` ou `as` au niveau du module, ne sont nommés que si l'appel ne donne sûrement aucun nom : le premier argument est absent, une fonction, `definePrefab()`, une `const` de celui-ci, ou un import nommé ou par défaut d'un tel prefab depuis un fichier script hors de `node_modules`. Le build lit ce fichier quand il transforme le fichier de l'acteur. Sans ligne `useActor` alors. Comme pour un appel nu, un second acteur de ce nom sur un moteur est refusé (`CORE:ACTOR_NAME_DUPLICATE`). |
| `gwen:prefab-name` | Donne à `const Bullet = definePrefab(list)` l'option `name: "Bullet"`. Un `name` écrit à la main et des options qui ne sont pas un objet littéral restent tels quels. `prefab.disableNameInjection` de `gwenVitePlugin()` la retire. |
| `gwen:layout-name` | Nomme `const Level1 = defineLayout(...)`. |
| `gwen:query-hoist` | Remonte le tableau de `useQuery([A, B])` dans une constante de module, sauf avec `optimizer: false`. |
| `gwen:hot-path-warn` | Avertit quand `useQuery`, `useService` ou `useWasmModule` est appelé dans un callback de frame. Elle ne modifie jamais la source. |

Un plugin peut ajouter une unité avant `buildStart` avec `register()` sur le pipeline. Un module en ajoute une avec `kit.addSourceTransform`. Le module de physique, les plugins de physique et `gwen()` le font :

| Unité | Enregistrée par | Rôle |
|---|---|---|
| `physics3d:bvh-prebake` | le module `physics3d` par `sourceTransforms` de `definePhysicsModule`, quand `bvhPrebake` vaut `true` (`packages/physics3d/src/module.ts#sourceTransforms`, `packages/physics3d/src/transforms/bvh-prebake.ts#createBvhPrebakeTransform`) | Réécrit un chemin `.glb` relatif passé à `useMeshCollider` ou `preloadMeshCollider`. |
| `gwen:variant-guard` | `gwen()`, une fois la config résolue (`packages/vite/src/index.ts:235-241`) | Lève `VITE:VARIANT_REQUIRED` pour un import par valeur d'un paquet dont le `./module` déclare un build du cœur dans `meta.coreBuild.id` (par exemple `physics2d`), quand le build résolu diffère, ou quand le paquet n'est pas dans `modules` et n'est apporté par aucun module. Elle lève aussi `VITE:MODULE_NOT_LISTED` pour un import par valeur d'un paquet qui exporte `./module` et que rien n'installe (`packages/vite/src/transforms/unlisted-module.ts#createUnlistedCheck`). Un import par valeur dans un fichier du dossier des plugins locaux installe son paquet pour tout le jeu. Elle lit un paquet à la demande, cherché depuis la racine en remontant. Elle n'édite jamais. |
| `gwen:constant-calls` | `gwen()`, quand un module a une règle `constantCalls` avec un `check` | Exécute ce `check` sur les données constantes de chaque appel de la règle, et arrête le module quand il refuse. Elle n'édite jamais. Voir [Appels à données constantes](/fr/kit/constant-calls). |

`gwenVitePlugin()` n'a pas de config résolue : il n'exécute pas la garde (`packages/vite/tests/transform-pipeline/variant-guard.test.ts:284`). Seuls les modules sous la racine du projet sont vérifiés.

`OPTIMIZER_UNITS` liste les unités qui s'exécutent sauf avec `optimizer: false`. Elles s'exécutent après les unités intégrées (`packages/vite/src/pipeline/registry.ts:24`, `packages/vite/src/plugins/index.ts:89`). Avec `optimizer: false`, elles ne sont pas enregistrées, et l'unité intégrée `gwen:query-hoist` non plus.

| Unité | Rôle |
|---|---|
| `gwen:hoist-chunk-columns` | Lit une seule fois, avant la boucle, chaque `chunk.get(Def)` d'une boucle de lignes de chunk. Voir [Remonter les lectures de colonnes](#hoisting-column-lookups). |

## Remonter les lectures de colonnes {#hoisting-column-lookups}

`chunk.get(Def)` dans une boucle de lignes est rappelé à chaque ligne. Avec `optimizer` activé, `gwen:hoist-chunk-columns` lit une seule fois chaque `chunk.get(Def)` distinct d'un `for` interne, dans une `const` placée juste avant ce `for`, et la boucle utilise la variable locale. Votre propre `const pos = chunk.get(Position)` garde son nom et devient `const pos = _gwen_c0;`. L'unité ne lit pas `chunk.count` dans une variable locale, n'ajoute aucun nombre à la sortie et ne trouve rien à changer dans sa propre sortie. Chaque nom généré `_gwen_c<N>` est unique dans le module : `N` augmente d'un système à l'autre et saute un nom que le module utilise déjà (`packages/vite/src/transforms/hoist-chunk-columns.ts:135`).

[`gwenLibrary()`](/fr/api/vite#gwen-library) hisse de la même façon les boucles d'un kit publié, et le kit tourne ensuite sur le core que chaque jeu installe. Pour toute la série 1.x, `chunk.get`, `chunk.entityId` et `chunk.count` ne déplacent aucune mémoire et ne libèrent aucune requête, et `get(D)` reste vrai jusqu'à un autre appel.

```ts
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import { Position, Velocity } from "./components";

export const Mover = defineSystem("Mover", () => {
  const q = useQuery([Position, Velocity]);
  onUpdate((dt) => {
    for (const chunk of q) {
      for (let i = 0; i < chunk.count; i++) {
        chunk.get(Position).x[i] += chunk.get(Velocity).vx[i] * dt;
      }
    }
  });
});
```

La boucle ci-dessus devient :

```ts
for (const chunk of q) {
  const _gwen_c0 = chunk.get(Position);
  const _gwen_c1 = chunk.get(Velocity);
  for (let i = 0; i < chunk.count; i++) {
    _gwen_c0.x[i] += _gwen_c1.vx[i] * dt;
  }
}
```

Un appel qui exécute votre code ou celui du moteur, comme `emit`, peut libérer la requête ou déplacer la mémoire. Une boucle avec un tel appel est quand même réécrite : rien n'est lu avant la boucle, une colonne est prise à son premier usage, et chaque appel remet les locaux à zéro. Quand la valeur de l'appel est utilisée, un `let` généré la garde pendant la remise à zéro :

```ts
for (let i = 0; i < chunk.count; i++) {
  chunk.get(Position).x[i] += chunk.get(Velocity).vx[i] * dt;
  if (isOut(i)) emit("mover:out", i);
}
```

devient :

```ts
let _gwen_c0;
let _gwen_c1;
let _gwen_r0;
for (let i = 0; i < chunk.count; i++) {
  (_gwen_c0 ??= chunk.get(Position)).x[i] += (_gwen_c1 ??= chunk.get(Velocity)).vx[i] * dt;
  if ((_gwen_r0 = isOut(i), _gwen_c0 = _gwen_c1 = undefined, _gwen_r0)) emit("mover:out", i), _gwen_c0 = _gwen_c1 = undefined;
}
```

Un appel dans une branche rare garde le gain. Un appel à chaque ligne gagne peu.

Une boucle n'est réécrite que si les sept préconditions sont réunies. Sinon elle reste telle que vous l'avez écrite, et un build de dev peut [avertir](#skipped-loops) :

1. **Boucle externe.** `for (const chunk of q)` avec une seule variable `const` et sans `await`. C'est une instruction directe de la fonction passée à `onBeforeUpdate`, `onUpdate`, `onAfterUpdate` ou `onRender`, et cet appel est une instruction directe d'une fabrique `defineSystem` ou `defineActor` (`packages/vite/src/transforms/hoist-chunk-columns.ts:280`, `packages/vite/src/transforms/hoist-chunk-columns.ts:293`).
2. **Requête.** `q` est une `const` qui est une instruction directe de la même fabrique, initialisée par `useQuery([A, B])` avec un seul tableau de noms simples (`packages/vite/src/transforms/hoist-chunk-columns.ts:199`).
3. **Définitions.** Chaque `chunk.get(D)` a un seul nom `D`, pris dans ce tableau, qui est un import ou une `const` de module. `chunk` est la variable de la boucle elle-même, pas une variable locale du même nom (`packages/vite/src/transforms/hoist-chunk-columns.ts:164`).
4. **Boucle interne.** Un `for` qui est une instruction directe du corps externe. Chacun est jugé seul.
5. **Corps.** Seulement les formes d'une boucle numérique simple : arithmétique, `let` et `const`, affectation, `if`, `for` imbriqué, appels (voir la règle suivante), `chunk.count`, et lectures et écritures de membres sur des valeurs `chunk.get(D)`. `as`, `satisfies`, `!` et les parenthèses sont conservés. Toute autre forme, comme une chaîne modèle, `new`, `await`, une fonction hors d'un appel, `try`, une étiquette ou une déstructuration, laisse la boucle inchangée. La liste est fermée : un type de nœud qui n'est pas nommé est refusé (`packages/vite/src/transforms/hoist-allow-list.ts:174`).
6. **Appels.** `Math.*` et `chunk.entityId(i)`, sans `?.`, n'exécutent pas votre code et ne déplacent rien : ils ne remettent rien à zéro. Tout autre appel est gardé tel qu'écrit, arguments compris : `addComponent`, `removeComponent`, `destroyEntity` et `createEntity` sont des appels comme les autres. Un appel en instruction entière reçoit la remise à zéro après lui (`emit(i), _gwen_c0 = undefined`). Une valeur utilisée est gardée dans un local généré pendant la remise à zéro, comme `isOut(i)` dans l'exemple ci-dessus ; ces locaux sont numérotés comme ceux des colonnes. Un `await`, un `yield` ou un `eval` dans un appel laisse la boucle inchangée, tout comme un membre de sa valeur (`f().x`). Une boucle qui ne lit des colonnes que dans des appels n'est pas touchée. Une instruction qui commence désormais par `(` reçoit un `;` devant elle quand l'instruction du dessus ne finit pas par un `;`. Une boucle laissée inchangée à cause d'un appel est journalisée `P5` (`packages/vite/src/transforms/hoist-opaque-calls.ts:59`).
7. **Pas de désactivation.** Voir ci-dessous.

`// @gwen-no-optimize` avant le `for` externe, avant l'appel de frame, avant une instruction qui les englobe, avant un `for` interne ou avant une instruction dans un `for` interne garde la boucle telle qu'écrite ; une boucle interne qui porte la directive, ou dont une instruction imbriquée la porte, reste entière, et ses voisines sont toujours hissées (`packages/vite/src/transforms/hoist-chunk-columns.ts:307`, `packages/vite/src/transforms/hoist-chunk-columns.ts:391`). Voir [Désactiver une optimisation](#opting-out).

### Boucles ignorées {#skipped-loops}

Quand `NODE_ENV` n'est pas `production`, l'unité avertit avec [`VITE:CHUNK_LOOP_NOT_HOISTED`](/fr/api/errors#vite-chunk-loop-not-hoisted), une fois par boucle, pour une boucle de lignes qu'elle laisse telle quelle (P1 à P5) et qui lit `chunk.get(Def)` à chaque ligne hors d'un appel. Pour P1, P2 et P4, la boucle de lignes est une boucle la plus externe du corps d'un `for...of` sur un `const` donné par `useQuery`. L'avertissement est placé sur la boucle de lignes. Il donne la ligne et le code de la construction en cause, une raison et une correction. Une transformation suivante ne le répète pas tant que la boucle de lignes, cette construction et la raison restent les mêmes, même sur une autre ligne. Une boucle modifiée est signalée de nouveau, comme une boucle corrigée puis cassée à nouveau. `// @gwen-no-optimize` le fait taire.

Toute autre boucle reste silencieuse. Une boucle de chunk que l'unité n'inspecte pas, comme sous un `if` dans le callback ou dans une fonction auxiliaire, reste silencieuse.

Avec `optimizer: { debug: true }`, écrit dans [`gwen.config.ts`](/fr/advanced/vite-config#optimizer) ou passé à la factory, l'unité journalise une ligne pour chaque boucle de lignes de chunk qu'elle inspecte et laisse telle quelle, par le logger de Vite. `vite dev` et `vite build` journalisent les mêmes lignes, dans l'ordre du source :

```text
[gwen:hot-path] skip src/systems/skipped.ts:8 — P5
```

`src/systems/skipped.ts` est le chemin du module relatif à la racine de Vite, `8` est la ligne de la boucle, et `P5` est la première précondition qu'elle a manquée. Une boucle interne est jugée dans l'ordre P7, P3, P5. La ligne est celle du `for...of` externe pour P1, P2 et P4, celle du `for` interne pour P3 et P5, et l'une ou l'autre pour P7. Avec `optimizer: true`, `{ debug: false }` ou sans rien, aucune ligne `skip` n'est journalisée.

Certaines boucles ne journalisent rien. Un `// @gwen-no-optimize` avant la première instruction du module, avant l'appel de frame, ou avant l'instruction de la fabrique qui contient la boucle externe cache la boucle à l'unité : aucune ligne n'est journalisée (seule une directive sur le `for...of` externe lui-même journalise P7). Un callback de frame passé par référence, comme `onUpdate(step)`, n'a aucune boucle à inspecter. Une boucle interne sans `chunk.get(Def)` hors d'un appel, qui passe toutes les préconditions, n'a rien à remonter : elle ne journalise rien non plus. Une boucle qui contient déjà une lecture `x ??= chunk.get(Def)` est laissée telle quelle et ne journalise rien.

## Quels appels sont reconnus

Une unité ne reconnaît jamais un appel par son texte. Elle résout l'appelé par la liaison d'import du module. Un appel compte quand il résout vers un export GWEN listé dans `CANONICAL` (`packages/vite/src/pipeline/canonical.ts:36`).

| Style | Exemple | Reconnu |
|---|---|---|
| Import nommé | `import { defineSystem } from '@gwenjs/core/system'` | Oui |
| Alias | `import { defineSystem as sys } from '@gwenjs/core/system'`, puis `sys(...)` | Oui |
| Espace de noms | `import * as gwen from '@gwenjs/core/system'`, puis `gwen.defineSystem(...)` | Oui |
| Auto-import | `defineSystem(...)` sans import, quand il est dans la liste d'auto-imports | Oui |
| Barrel du projet | `import { defineSystem } from './barrel'` où le barrel ré-exporte GWEN | Oui |
| Local qui masque | une `function defineSystem() {}` locale masque l'import | Non |
| Membre d'un autre objet | `utils.defineSystem(...)` où `utils` n'est pas un import d'espace de noms | Non |
| Autre paquet | `import { defineSystem } from 'some-lib'` | Non |

Les règles sont dans `packages/vite/src/pipeline/resolve-callee.ts` : un membre d'espace de noms demande un import d'espace de noms (`:192-199`), une déclaration locale l'emporte sur l'import (`:215`), et un auto-import ne vaut que pour un nom sans déclaration (`:214`). Une source hors de `CANONICAL` ne correspond jamais (`packages/vite/src/pipeline/canonical.ts:81-88`). Le pipeline suit les barrels du projet avant l'exécution des unités (`packages/vite/src/pipeline/transform-pipeline.ts:351`). Les scanners ne les suivent pas (voir plus bas).

## Recherches à chaque frame {#per-frame-lookups}

`gwen:hot-path-warn` journalise un avertissement de build quand `useQuery`, `useService` ou `useWasmModule` est appelé dans la fonction passée à `onBeforeUpdate`, `onUpdate`, `onAfterUpdate` ou `onRender` (`packages/vite/src/transforms/hot-path-warn.ts:60`). Cette fonction s'exécute à chaque frame, donc la recherche aussi. L'unité lit la source et ne déplace rien. Elle journalise une fois par site d'appel, avec le code `VITE:HOT_PATH_LOOKUP`, et le build n'échoue jamais à cause d'elle (`packages/vite/src/transforms/hot-path-warn.ts:94`).

Les règles :

- Les noms sont les fonctions GWEN résolues : un alias comme `useService as svc` est trouvé.
- Un `defineSystem` ou un `defineActor` dans le callback a son propre setup. Une recherche dans ce setup n'est pas signalée.
- Une autre fonction dans le callback, comme `forEach(() => ...)`, ne change pas la réponse : la recherche reste à chaque frame.
- Une recherche dans les arguments de l'appel de frame, comme dans `onUpdate(useService("k").tick)`, s'exécute une fois et n'est pas signalée.
- Une référence de fonction, comme dans `onUpdate(tick)`, n'a pas de corps à lire ici : rien n'est signalé.

Appelez la recherche une fois dans le setup et utilisez la valeur capturée dans le callback. Pour un service qui peut être absent ou remplacé, gardez `optionalService(engine, key)` depuis le setup et lisez `.current` dans le callback :

```ts
import { useEngine } from "@gwenjs/core";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { optionalService } from "@gwenjs/kit/plugin";

export const Audio = defineSystem("Audio", () => {
  const audio = optionalService(useEngine(), "audio");
  onUpdate(() => {
    audio.current?.play("tick");
  });
});
```

Chaque transformation d'un module journalise ses propres avertissements de recherche (`packages/vite/src/pipeline/transform-pipeline.ts:440-444`) : une nouvelle transformation dans `vite dev` les journalise donc à nouveau.

## Désactiver une optimisation {#opting-out}

`// @gwen-no-optimize` désactive les unités d'optimisation là où il s'applique (`packages/vite/src/pipeline/opt-out.ts:27`). Seules `gwen:query-hoist` (`packages/vite/src/transforms/query-hoist.ts:191`), `gwen:hot-path-warn` (`packages/vite/src/transforms/hot-path-warn.ts:70`) et `gwen:hoist-chunk-columns` (`packages/vite/src/transforms/hoist-chunk-columns.ts:391`) le lisent. Pour désactiver les deux remontées dans tout le jeu, écrivez [`optimizer: false`](/fr/advanced/vite-config#optimizer).

- **Jeton exact.** Le texte du commentaire doit être `@gwen-no-optimize` et rien d'autre. `// @gwen-no-optimize-later` et `// @gwen-no-optimize please` ne sont pas des directives (`packages/vite/src/pipeline/opt-out.ts:32`).
- **Formes de commentaire.** `// ...` et `/* ... */` fonctionnent. Un JSDoc `/** ... */` ne fonctionne pas.
- **Tout le module.** Une directive placée avant la première instruction du module, y compris comme commentaire de tête de cette instruction, couvre tout le module (`packages/vite/src/pipeline/opt-out.ts:38`).
- **Un seul nœud.** Ailleurs, une directive couvre le nœud qui la suit : une instruction de premier niveau, un appel de frame comme `onUpdate(...)`, ou une instruction dans un callback. Pour `gwen:hot-path-warn`, une directive au-dessus d'une instruction dans un callback fait taire les recherches de cette instruction. Pour `gwen:query-hoist`, une directive compte sur l'instruction de premier niveau qui contient l'appel, sur l'appel `useQuery(...)` lui-même, ou avant la première instruction ; une directive sur une instruction interne d'un callback fait taire `gwen:hot-path-warn` seulement. `isOptedOut` répond pour le nœud qu'il reçoit et ne consulte pas ses ancêtres : chaque unité vérifie les nœuds englobants qui l'intéressent (`packages/vite/src/pipeline/opt-out.ts:41`).
- **Commentaire de tête seulement.** Seul le commentaire juste avant le nœud compte. Si un autre commentaire se trouve entre la directive et le nœud, la directive ne s'applique pas.

```ts
export const Audio = defineSystem("Audio", () => {
  onUpdate(() => {
    // @gwen-no-optimize
    const sfx = useService("audio");
  });
});
```

Les autres unités ne lisent pas la directive : `gwen:async-context` enveloppe les `await`, les unités de nom insèrent des noms et `gwen:variant-guard` protège le build, ce ne sont pas des optimisations. Les transformations de source des kits ne la voient pas : seul le contexte interne du pipeline porte `isOptedOut` (`packages/vite/src/pipeline/types.ts:129`).

## Erreurs

Le pipeline lève ou journalise ces codes. Chaque entrée de la page donne la cause et le correctif.

| Code | Quand |
|---|---|
| [`VITE:TRANSFORM_PARSE_FAILED`](/fr/api/errors#vite-transform-parse-failed) | Un module a une erreur de syntaxe. Le message commence par `<fichier>:<ligne>:<colonne>`. |
| [`VITE:TRANSFORM_EDIT_CONFLICT`](/fr/api/errors#vite-transform-edit-conflict) | Deux unités éditent des plages qui se chevauchent dans un module. |
| [`VITE:TRANSFORM_UNSUPPORTED`](/fr/api/errors#vite-transform-unsupported) | `register()` est appelé après `buildStart`, ou une unité rencontre une forme qu'elle ne sait pas réécrire, comme un `useActor(Y)` dont `Y` n'est pas à la portée du module. |
| [`VITE:VARIANT_REQUIRED`](/fr/api/errors#vite-variant-required) | Un module importe par valeur un paquet dont le `./module` déclare un build du cœur que le build résolu n'autorise pas, ou qui n'est pas dans `modules` et n'est apporté par aucun module. |
| [`VITE:HOT_PATH_LOOKUP`](/fr/api/errors#vite-hot-path-lookup) | Un avertissement, pas une erreur : une recherche s'exécute dans un callback de frame. Le build continue. |
| [`VITE:CHUNK_LOOP_NOT_HOISTED`](/fr/api/errors#vite-chunk-loop-not-hoisted) | Un avertissement de dev, une fois par boucle : une boucle de lignes laissée telle quelle lit `chunk.get()` à chaque ligne. |

## Scanners

Certaines étapes du build ont besoin de faits sur plusieurs fichiers à la fois, pas d'une réécriture. `@gwenjs/vite/scanners` y répond : noms de scènes, exports `defineHooks`, noms `defineLayout`, noms d'easing et noms `loadWasmModule`. Les scanners suivent les règles du pipeline :

- Ils analysent avec `parseModule` : un fichier avec une erreur de syntaxe lève `VITE:TRANSFORM_PARSE_FAILED`. Aucun fichier n'est ignoré.
- Un fichier illisible lève le même code. Le message est `<file> could not be read.` et `cause` est l'erreur Node (`packages/vite/src/scanners/read.ts:39`).
- Ils reconnaissent les appelés par les liaisons d'import. Un appel sans import demande l'option `autoImports`. L'exception est `scanWasmModuleNames` : il reconnaît le nom de méthode `loadWasmModule` sur n'importe quel objet.
- Ils ne suivent pas les barrels : `followed` est vide (`packages/vite/src/scanners/read.ts:50`). Importez la fonction GWEN depuis son paquet dans un fichier scanné, ou comptez sur les auto-imports.

Voir [`@gwenjs/vite/scanners`](/fr/api/vite#vite-scanners) pour les signatures.

## Glue WASM d'un build de production {#release-wasm-glue}

La glue WASM est le fichier `@gwenjs/core/wasm/<variant>/factory`. Elle charge le binaire du cœur. Dans un build de production, `gwen:release-glue` donne à l'entrée générée une copie plus petite.

La copie omet deux parties :

- `init`, le chargeur asynchrone de wasm-bindgen. Le moteur compile lui-même le binaire et appelle `initSync`.
- La liste des noms d'export, `CONTRACT.rawExports`. Le build l'a comparée au binaire placé à côté de la glue. S'il manque un nom, la liste reste.

Au chargement, le moteur compare toujours l'identifiant de build. Le binaire d'un autre build donne donc [`CORE:WASM_GLUE_MISMATCH`](/fr/api/errors#core-wasm-glue-mismatch).

Un binaire modifié qui garde son identifiant de build n'est pas vu par cette vérification. Si le démarrage a besoin d'un export disparu, le jeu reçoit [`CORE:WASM_LOAD_ERROR`](/fr/api/errors#core-wasm-load-error). Un autre export manquant n'échoue qu'au premier appel qui l'utilise.

Ceux-ci lisent le fichier tel qu'il est sur le disque :

- `gwen dev` ;
- un build avec `--mode development` ;
- Node ;
- un jeu qui importe lui-même `@gwenjs/core/wasm/<variant>/factory`.
