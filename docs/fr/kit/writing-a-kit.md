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

## Rester ouvert {#open}

Un jeu agit sur un kit de quatre façons. Les fichiers ci-dessous remplacent ou complètent ceux du jeu ci-dessus.

### Un paramètre {#parameter}

`worth` dit combien vaut une pièce : 1 si le jeu ne dit rien.

<<< @/../packages/integration/tests/fixtures/first-kit/open/gwen.config.ts

### Un événement {#event}

Après chaque pièce, le kit émet `coins:taken` avec le total. La scène l'écoute :

<<< @/../packages/integration/tests/fixtures/first-kit/open/src/scenes/level.ts

### Une valeur rendue {#returned}

`useCoins()` rend la bourse. La porte du jeu la consulte et s'ouvre :

<<< @/../packages/integration/tests/fixtures/first-kit/open/src/actors/Door.ts

### Une entrée partagée {#shared}

`Score` écrit avec `#gwen/hud`, comme `Coin` dessine avec `#gwen/visual`. Il faut dans le jeu un module qui implémente `hud`.

<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/score.ts

## Séparer les entrées {#entries}

`useCoinShake(camera)` importe `@gwenjs/camera-core`, un peer facultatif du kit. Il a donc son entrée à part, `coins-kit/shake` :

<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/shake.ts

Supposons maintenant un « barrel » : un seul fichier qui réexporte tout, placé à la racine du kit.

<<< @/../packages/integration/tests/fixtures/first-kit/barrel/all.ts

Un jeu dans lequel le kit ne trouve pas `@gwenjs/camera-core` ne se construit plus, même s'il ne secoue rien. Le plugin vient de la racine, et la racine importe désormais la caméra. L'erreur nomme le paquet. Avec des entrées séparées, ce même jeu se construit.

## Quitter le kit {#leave}

On sort du kit en quatre étapes. Après chacune, `vite build` réussit et le jeu tourne. On peut s'arrêter où l'on veut.

### 1. Un réglage {#setting}

Commencez par les chiffres :

<<< @/../packages/integration/tests/fixtures/first-kit/open/gwen.config.ts

### 2. Votre acteur {#actor}

Écrivez votre pièce en gardant la règle du kit, puis faites-la apparaître à la place de `Coin` :

::: code-group
<<< @/../packages/integration/tests/fixtures/first-kit/leave/2-actor/src/actors/MyCoin.ts [src/actors/MyCoin.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/leave/2-actor/src/scenes/level.ts [src/scenes/level.ts]
:::

### 3. Votre scène {#own-scene}

Placez vos pièces et affichez votre propre score :

<<< @/../packages/integration/tests/fixtures/first-kit/leave/3-scene/src/scenes/level.ts

### 4. Plus de kit {#no-kit}

Écrivez la règle vous-même, sous le même nom d'événement : la scène ne bouge pas. Déclarez physics2d et le moteur de rendu dans la configuration, puis retirez `coins-kit` de `package.json` :

::: code-group
<<< @/../packages/integration/tests/fixtures/first-kit/leave/4-no-kit/src/actors/MyCoin.ts [src/actors/MyCoin.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/leave/4-no-kit/gwen.config.ts [gwen.config.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/leave/4-no-kit/package.json [package.json]
:::

## Vérifier le kit {#check}

Ajoutez `@gwenjs/plugin-conformance` aux `devDependencies`, en version exacte. Construisez, puis lancez `pnpm exec gwen-conformance check --profile kit`. La commande annonce `0 findings` quand le kit contient aussi `public-api.snap.json` (les noms publics, écrits par la même commande avec `--write`), un `README.md` qui cite chacun d'eux, et sa `LICENSE`. Un dépôt de kit ajoute d'autres fichiers, comme un test et un job de CI : voir [Plugin conformance](/fr/kit/plugin-conformance). Pour livrer le kit compilé, voir [Publier un kit](/fr/kit/publish-a-kit).

## L'installer {#install}

Les paquets GWEN v1 ne sont pas encore sur npm. `pnpm pack` produit l'archive du kit. Le jeu l'installe avec les archives des paquets GWEN, tirées du dépôt GWEN avec une version `1.x` (le dépôt affiche encore `0.x`), et désignées dans `pnpm.overrides`. Il déclare le kit et les peers que celui-ci réclame. Avec `strict-peer-dependencies=true` et `auto-install-peers=false`, un jeu sans physics2d ne s'installe pas : `missing peer @gwenjs/physics2d`. Le mode strict signale aussi `@emnapi/core` et `@emnapi/runtime`, des peers d'une dépendance indirecte de `@gwenjs/vite` : ajoutez `@emnapi/*` à `pnpm.peerDependencyRules.ignoreMissing`. Réglez aussi `dedupe-peer-dependents=false` : sinon pnpm 10 cherche sur npm un peer de `@gwenjs/camera-core`, et s'arrête.

<<< @/../packages/integration/tests/fixtures/first-kit/game/package.json
