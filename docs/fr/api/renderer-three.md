---
title: '@gwenjs/renderer-three'
description: Plugin officiel qui dessine la scène avec three.js sur un canvas WebGL. Il vit dans son propre dépôt.
---

# `@gwenjs/renderer-three`

`@gwenjs/renderer-three` est un plugin officiel. Il ajoute un canvas WebGL à l'hôte de rendu et dessine à chaque frame ce que voient les caméras actives, avec three.js. `useThree()` lie un acteur à un objet three.js qui suit la pose de l'acteur : `transform:3d` par défaut, `transform:2d` ou un callback. Quand le moteur s'arrête, le plugin retire le canvas et libère la scène.

Le plugin vit dans son propre dépôt, [gwenjs/renderer-three](https://github.com/gwenjs/renderer-three). Son guide, sa référence d'API et ses codes d'erreur sont sur son propre site : [gwenjs.github.io/renderer-three](https://gwenjs.github.io/renderer-three/fr/). Commencez par [Démarrage](https://gwenjs.github.io/renderer-three/fr/getting-started), puis lisez [Poses](https://gwenjs.github.io/renderer-three/fr/guide/poses), [Cycle de vie](https://gwenjs.github.io/renderer-three/fr/guide/lifecycle) et la [référence d'API](https://gwenjs.github.io/renderer-three/fr/api/).

## Installation

```bash
gwen add @gwenjs/renderer-three
```

La commande installe `@gwenjs/renderer-three` et l'ajoute à `modules` dans `gwen.config.ts`. Les options se placent sous `rendererThree` : voir le guide du plugin.

```bash
pnpm add @gwenjs/renderer-three
```

## Dépendances peer

`@gwenjs/core`, `@gwenjs/kit` et `@gwenjs/schema` sont des dépendances peer. Installez-les aux versions que votre projet utilise déjà. `three` est livré avec le plugin et réexporté par `@gwenjs/renderer-three/three` : importez three.js depuis cette entrée pour que le jeu et le plugin partagent une seule copie.

## Ce dont il a besoin

Le plugin a besoin de l'hôte de rendu (`layerManager`), des services `transform:2d` et `transform:3d`, et d'un plugin de caméra qui écrit un état pour un viewport. Voir [Viewports](../rendering/viewports.md).

## Erreurs

Chaque erreur du plugin a un code qui commence par `RENDERER_THREE:`. Les codes sont documentés sur le site du plugin : [gwenjs.github.io/renderer-three/fr/api/errors](https://gwenjs.github.io/renderer-three/fr/api/errors).

- [RENDERER_THREE:WEBGL_UNAVAILABLE](https://gwenjs.github.io/renderer-three/fr/api/errors#renderer-three-webgl-unavailable)
- [RENDERER_THREE:NOT_MOUNTED](https://gwenjs.github.io/renderer-three/fr/api/errors#renderer-three-not-mounted)
- [RENDERER_THREE:OBJECT_ALREADY_ATTACHED](https://gwenjs.github.io/renderer-three/fr/api/errors#renderer-three-object-already-attached)

Ce site liste le préfixe dans [Erreurs](./errors.md#espaces-de-noms).
