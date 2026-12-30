---
title: Créer un kit
description: Faire un petit kit de pièces, le vérifier, puis l'installer dans un jeu qui tourne.
---

# Créer un kit

Un kit est un sur-ensemble de plugins, avec ses propres composables et helpers. Chacun y prend ce qu'il veut et l'utilise comme il veut. Cette page construit `coins-kit`, dont les noms portent le préfixe `coins:`.

## Le kit {#kit}

Le manifeste déclare un kit (`gwen.type`) et son préfixe (`hookNamespace`). Une pièce est un capteur physique : `@gwenjs/physics2d` est donc un peer obligatoire. La racine, `src/index.ts`, réunit un plugin, ses composables et la règle d'une pièce : elle ne dessine rien et marche avec n'importe quel renderer. L'acteur prêt à l'emploi a sa propre entrée, `src/coin.ts`, qui dessine avec `#gwen/visual` : le kit ne nomme aucun renderer, et `src/visual.d.ts` donne les types. `src/module.ts` apporte physics2d, et un renderer dans un emplacement optionnel. Le nom `renderer` est public : le changer casse les jeux. Avec un `tsconfig.json`, `pnpm run build` produit `dist`.

::: code-group
<<< @/../packages/integration/tests/fixtures/first-kit/kit/package.json [package.json]
<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/index.ts [src/index.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/coin.ts [src/coin.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/visual.d.ts [src/visual.d.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/module.ts [src/module.ts]
:::

## La configuration du jeu {#config}

Dans un projet Vite avec le plugin `gwen()`, une ligne apporte le kit, physics2d et `@gwenjs/renderer-html`. Un jeu sans `@gwenjs/renderer-html` écrit `coins({ modules: { renderer: false } })`. `coins-kit/coin` demande alors un autre module qui [fournit `visual`](/fr/kit/custom-module#contract-entries) : sans lui, ne l'importez pas, et appelez `useCoinPickup()` depuis votre propre acteur. L'entrée `visual` de `@gwenjs/renderer-html` n'est pas encore publiée.

<<< @/../packages/integration/tests/fixtures/first-kit/game/gwen.config.ts

## Une scène qui se joue {#scene}

Le héros avance vers la droite et ramasse une pièce : le compteur du kit passe de 0 à 1, l'autre pièce reste.

::: code-group
<<< @/../packages/integration/tests/fixtures/first-kit/game/src/scenes/level.ts [src/scenes/level.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/game/src/actors/Hero.ts [src/actors/Hero.ts]
:::

## Vérifier le kit {#check}

Ajoutez `@gwenjs/plugin-conformance` aux `devDependencies`, en version exacte. Construisez, puis lancez `pnpm exec gwen-conformance check --profile kit`. La commande annonce `0 findings` quand le kit contient aussi `public-api.snap.json` (les noms publics, écrits par la même commande avec `--write`), un `README.md` qui cite chacun d'eux, et sa `LICENSE`. Un dépôt de kit ajoute d'autres fichiers, comme un test et un job de CI : voir [Plugin conformance](/fr/kit/plugin-conformance).

## L'installer {#install}

Les paquets GWEN v1 ne sont pas encore sur npm. `pnpm pack` produit l'archive du kit. Le jeu l'installe avec les archives des paquets GWEN, tirées du dépôt GWEN avec une version `1.x` (le dépôt affiche encore `0.x`), et désignées dans `pnpm.overrides`. Il déclare le kit et les peers que celui-ci réclame. Avec `strict-peer-dependencies=true` et `auto-install-peers=false`, un jeu sans physics2d ne s'installe pas : `missing peer @gwenjs/physics2d`. Le mode strict signale aussi `@emnapi/core` et `@emnapi/runtime`, des peers d'une dépendance indirecte de `@gwenjs/vite` : ajoutez `@emnapi/*` à `pnpm.peerDependencyRules.ignoreMissing`.

<<< @/../packages/integration/tests/fixtures/first-kit/game/package.json
