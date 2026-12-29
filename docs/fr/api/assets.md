---
title: '@gwenjs/assets'
description: Plugin officiel qui charge des assets typés pendant le preload de scène. Il vit dans son propre dépôt.
---

# `@gwenjs/assets`

`@gwenjs/assets` est un plugin officiel. Il charge les images, les fichiers audio et les fichiers JSON qu'une scène déclare pendant le preload de scène, les met en cache par moteur, et donne à la scène des handles typés prêts quand `onEnter` s'exécute. Un chargement qui échoue rejette la transition avec `CORE:SCENE_PRELOAD_FAILED`, et l'erreur `ASSETS:` en est la `cause`.

Le plugin vit dans son propre dépôt, [gwenjs/assets](https://github.com/gwenjs/assets). Sa référence d'API, son guide et ses codes d'erreur sont sur son propre site : [gwenjs.github.io/assets](https://gwenjs.github.io/assets/).

## Installation

```bash
gwen add @gwenjs/assets
```

La commande installe `@gwenjs/assets` et l'ajoute à `modules` dans `gwen.config.ts`. Le build ajoute alors le plugin au bundle. Un projet qui ne le liste pas n'embarque aucun code d'assets.

```bash
pnpm add @gwenjs/assets
```

## Dépendances peer

`@gwenjs/core`, `@gwenjs/kit`, `@gwenjs/renderer-core` et `@gwenjs/schema` sont des dépendances peer. Installez-les aux versions que votre projet utilise déjà.

## Erreurs

Chaque erreur du plugin a un code qui commence par `ASSETS:`. Les codes sont documentés sur le site du plugin : [gwenjs.github.io/assets/api/errors](https://gwenjs.github.io/assets/api/errors). Ce site liste le préfixe dans [Erreurs](./errors.md#espaces-de-noms).
