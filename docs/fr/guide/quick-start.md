---
title: Démarrage rapide
description: Obtenez un projet GWEN exécuté en moins de cinq minutes.
---

# Démarrage rapide

Le moyen le plus rapide de démarrer un projet GWEN est la commande `gwen init`. En quelques secondes, vous aurez un modèle de jeu fonctionnel avec tous les outils configurés.

## Prérequis

- **Node.js 22 (≥ 22.18.0) ou Node.js ≥ 24.3.0** et **pnpm 8+**
- Aucun Rust requis—WASM est livré précompilé dans les packages npm

::: tip
Si vous n'avez pas pnpm, installez-le globalement : `npm install -g pnpm`
:::

## Créer un projet

La v1 n'est pas encore sur npm : le projet créé par la CLI publiée (0.1.0) ne s'installe pas.

```sh
pnpm dlx @gwenjs/cli init my-game
cd my-game
pnpm install
pnpm dev
```

Ouvrez `http://localhost:3000` pour jouer à votre premier jeu.

## Disposition du projet

Le scaffold crée un projet de jeu structuré :

```
my-game/
├── gwen.config.ts           # Config de compilation (modules, options moteur)
├── package.json
├── tsconfig.json
├── oxlint.json
├── .oxfmtrc.json
├── README.md
└── src/
    ├── components/          # Définitions defineComponent()
    │   └── Game.ts
    ├── systems/             # Implémentations defineSystem()
    │   ├── Collision.ts
    │   ├── Input.ts
    │   ├── Movement.ts
    │   ├── Render.ts
    │   └── Spawn.ts
    ├── scenes/              # Définitions defineScene()
    │   ├── GameScene.ts
    │   ├── MenuScene.ts
    │   └── PauseScene.ts
    ├── actors/              # defineActor() — entités basées sur les instances
    │   ├── Asteroid.ts
    │   └── Player.ts
    ├── prefabs/             # definePrefab() — modèles réutilisables
    │   ├── Asteroid.ts
    │   ├── Bullet.ts
    │   └── Player.ts
    ├── plugins/             # vos plugins
    ├── assets/              # ressources du jeu
    └── utils/               # utilitaires partagés
```

## Configuration de compilation — `gwen.config.ts`

Définissez les options du moteur à la compilation :

<<< @/../examples/hello-light/gwen.config.ts#config{ts}

## Votre premier composant

Un composant est une donnée. Définissons un composant `Position` :

**src/components/Position.ts**

<<< @/../examples/hello-light/src/components/Position.ts{ts}

## Votre premier système

Les systèmes itèrent sur les entités et les mettent à jour à chaque frame.

**src/systems/Movement.ts**

<<< @/../examples/hello-light/src/systems/Movement.ts{ts}

## Votre première scène

**src/scenes/GameScene.ts**

<<< @/../examples/hello-light/src/scenes/GameScene.ts{ts}

## Exécutez-le

```sh
pnpm dev
```

Ouvrez votre navigateur. Vous devriez voir votre jeu s'exécuter—le système de mouvement met à jour les positions à chaque frame, et vous voyez le résultat rendu.

## Étapes suivantes

- **[Installation](/fr/guide/installation)** — Ajoutez GWEN à un projet existant.
- **[Structure du projet](/fr/guide/project-structure)** — Comprendre l'anatomie d'un projet GWEN.
- **[Le moteur](/fr/essentials/engine)** — Apprenez la configuration et le démarrage du moteur.
- **[Composants](/fr/essentials/components)** — Concevez des schémas de composants.
- **[Systèmes](/fr/essentials/systems)** — Maîtrisez les requêtes et crochets de cycle de vie des systèmes.
