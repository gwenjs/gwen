---
title: '@gwenjs/audio'
description: Plugin officiel qui joue des sons par bus sur Web Audio, avec spatialisation 2D et 3D. Il vit dans son propre dépôt.
---

# `@gwenjs/audio`

`@gwenjs/audio` est un plugin officiel. Il joue des sons par bus nommés sur un contexte Web Audio par moteur. Il place un son dans le champ stéréo en 2D et le positionne en 3D depuis la caméra qui sert d'auditeur. `useSound` joue un son depuis un acteur, un système, ou `onEnter` et `onExit`. Le son d'un acteur s'arrête quand l'acteur est détruit.

Le plugin vit dans son propre dépôt, [gwenjs/audio](https://github.com/gwenjs/audio). Sa référence d'API, son guide et ses codes d'erreur sont sur son propre site : [gwenjs.github.io/audio](https://gwenjs.github.io/audio/).

## Installation

```bash
gwen add @gwenjs/audio
```

La commande installe `@gwenjs/audio` et l'ajoute à `modules` dans `gwen.config.ts`. Le build ajoute alors le plugin au bundle. Un projet qui ne le liste pas n'embarque aucun code audio.

```bash
pnpm add @gwenjs/audio
```

## Dépendances peer

`@gwenjs/core`, `@gwenjs/kit` et `@gwenjs/schema` sont des dépendances peer. Installez-les aux versions que votre projet utilise déjà.

## Sans navigateur

Sans `AudioContext` (Node, tests), `play()` ne démarre rien et ne lève rien. Pour exécuter une scène qui utilise des refs audio sans navigateur, donnez au plugin assets un loader factice : voir la [recette audio sans navigateur](https://gwenjs.github.io/assets/api/#headless-audio).

## Erreurs

Chaque erreur du plugin a un code qui commence par `AUDIO:`. Les codes sont documentés sur le site du plugin : [gwenjs.github.io/audio/api/errors](https://gwenjs.github.io/audio/api/errors). Ce site liste le préfixe dans [Erreurs](./errors.md#espaces-de-noms).
