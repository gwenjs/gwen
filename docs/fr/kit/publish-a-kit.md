---
title: Publier un kit
description: Compiler un kit avec gwenLibrary(), le vérifier, puis le livrer à un jeu.
---

# Publier un kit

La construction d'un jeu ne touche jamais à `node_modules` : un paquet publié livre son code compilé. Cette page publie `@publish-kit/drops`, un kit en un seul fichier source. Ce que [Créer un kit](/fr/kit/writing-a-kit) dit d'un kit reste vrai.

## La configuration {#config}

`gwenLibrary()` est le seul plugin. Il demande `build.lib`, avec une entrée par sous-chemin. Le profil kit exige un sous-chemin `./module`, il y en a donc deux :

<<< @/../packages/integration/tests/fixtures/publish-kit/kit/vite.config.ts

Ne publiez jamais un paquet avec `gwen()` ni `gwenVitePlugin()`. Ce sont les plugins d'un jeu : ils écrivent `true` ou `false` à la place de `__GWEN_DEV__`, et le paquet perdrait ses vérifications de développement, ou les garderait, dans tous les jeux.

Pour ce que `gwenLibrary()` compile, voir [`gwenLibrary()`](/fr/api/vite#gwen-library).

## Le source {#source}

Écrivez vos imports : il n'y a pas d'auto-import. Écrivez `/* @__PURE__ */` devant chaque appel `define*` du premier niveau : le profil kit refuse un appel `define*` qu'un bundle garde. Pour une vérification de développement, lisez `__GWEN_DEV__` sans rien de plus : ne le déclarez pas, `gwenLibrary()` écrit la garde `typeof`.

::: code-group
<<< @/../packages/integration/tests/fixtures/publish-kit/kit/src/index.ts [src/index.ts]
<<< @/../packages/integration/tests/fixtures/publish-kit/kit/src/module.ts [src/module.ts]
:::

## Les types {#types}

`tsc` écrit les types à côté des fichiers compilés. `vite build` vide `dist`, il passe donc en premier.

<<< @/../packages/integration/tests/fixtures/publish-kit/kit/tsconfig.json

Les types peuvent nommer `@gwenjs/schema` quand votre source ne le fait pas : ceux d'un composant exporté le font. Ajoutez-le aux `peerDependencies`, et utilisez un de ses types dans votre source : sinon la vérification signale un peer inutilisé.

## Le manifeste {#manifest}

- `peerDependencies` : chaque paquet GWEN que le kit importe, et que le jeu apporte. `devDependencies` : les outils de la construction, chaque `@gwenjs/*` en version exacte.
- `files` : ce que contient l'archive. `sideEffects: false` : un bundler peut écarter ce qui n'est pas importé. `exports` : chaque entrée, avec ses `types` et son `import`.

<<< @/../packages/integration/tests/fixtures/publish-kit/kit/package.json

## Le vérifier {#check}

Construisez, puis lancez `pnpm exec gwen-conformance check --profile kit`, comme dans [Créer un kit](/fr/kit/writing-a-kit#check). Il refuse un paquet construit sans `gwenLibrary()` (`CONFORMANCE:NOT_COMPILED`). Ensuite `pnpm pack` produit l'archive : lisez ses fichiers avant de la publier.

## Ce que le jeu reçoit {#game}

Le jeu déclare le module du kit :

<<< @/../packages/integration/tests/fixtures/publish-kit/game/gwen.config.ts

- Ses acteurs et ses systèmes portent le nom de leur variable, jusque dans l'inspecteur.
- Un acteur apporte les acteurs dont il a besoin.
- Un `await` dans `onEnter` garde le moteur : `useActor()` marche après lui.
- Les vérifications du kit parlent pendant le développement, et ne sont pas dans la construction de production.
- Ce qu'il n'importe pas n'est pas dans son bundle.
- Les types du kit : un mauvais usage ne compile pas.

## L'avertissement dans un jeu {#not-compiled}

Le build d'un jeu et `gwen dev` avertissent une fois pour chaque paquet installé qui n'est pas compilé (`VITE:PACKAGE_NOT_COMPILED`). Le jeu se construit quand même. Mais il peut perdre un nom dans les messages, les acteurs dont un acteur a besoin, et un composable après `await`.

- **Vous faites un jeu.** Mettez le paquet à jour. Si l'avertissement reste, prévenez son auteur et envoyez-lui cette page.
- **Vous faites un kit.** Construisez-le avec `gwenLibrary()` ([la config](#config)), [vérifiez-le](#check), puis publiez une nouvelle version.

Ni les paquets `@gwenjs/*` ni un paquet lié depuis l'extérieur de `node_modules` ne sont vérifiés.

## Les versions {#versions}

Les noms que le code compilé importe de GWEN sont la version de la construction : il n'y a aucun tampon. Un kit construit aujourd'hui n'importe que des noms qui gardent leur forme jusqu'à la prochaine majeure. Une nouvelle forme prend un nouveau nom.
