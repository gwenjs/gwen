---
title: Tween & Animation
description: Interpolation déclarative de valeurs pour des animations fluides.
---

# Tween & Animation

Les tweens sont la façon standard d'animer des valeurs numériques, des vecteurs et des couleurs dans GWEN. Au lieu de gérer manuellement l'état de l'animation, vous déclarez une valeur de départ, une valeur finale et une durée—le moteur gère l'interpolation et applique une courbe de facilitation.

## Les bases

Créez un tween à l'intérieur d'un système en utilisant `useTween()` :

```ts
import { useTween } from '@gwenjs/core/tween'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

export const FadeSystem = defineSystem(() => {
  const opacity = useTween<number>({
    duration: 0.5,
    easing: 'easeInOut',
  })

  onUpdate(() => {
    // opacity.value se met à jour automatiquement à chaque image
    mesh.material.opacity = opacity.value

    // Lancez le tween lorsqu'une condition est remplie
    if (shouldFade && !opacity.playing) {
      opacity.play({ from: 1, to: 0 })
    }
  })
})
```

Le tween interpole automatiquement entre `from` et `to` sur `duration` secondes. La fonction `easing` façonne la courbe—dans ce cas, `easeInOut` commence lentement, accélère au milieu, puis ralentit à nouveau.

### Faciliteurs disponibles

GWEN inclut des fonctions de facilitation standard :

| Easing | Courbe | Cas d'usage |
|---|---|---|
| `linear` | Vitesse constante | Transitions UI, mouvement régulier |
| `easeIn` | Démarrage lent | Emphase ciblée |
| `easeOut` | Fin lente | Décroissance naturelle |
| `easeInOut` | Démarrage et fin lents | Animations UI fluides |
| `easeInBack` | Léger dépassement au démarrage | Entrées dynamiques |
| `easeOutBack` | Léger dépassement à la fin | Sorties dynamiques |
| `easeInBounce` | Démarrage rebondissant | Effets d'impact |
| `easeOutBounce` | Fin rebondissante | Effets d'atterrissage |

Vous pouvez également fournir une fonction de facilitation personnalisée : `(t: number) => number` où `t` varie de 0 à 1.

## Séquencer des animations

`useSequence` enchaîne des tweens, des attentes temporisées et des fonctions en une seule séquence ordonnée. Utile pour les animations d'introduction, les cinématiques ou tout flux en plusieurs étapes :

```typescript
import { useTween, useSequence } from '@gwenjs/core/tween'
import { defineSystem } from '@gwenjs/core/system'
import { onStart } from '@gwenjs/core/actor'

export const IntroSystem = defineSystem(() => {
  const fadeIn  = useTween<number>({ duration: 0.4, easing: 'easeOutQuad' })
  const moveUp  = useTween<number>({ duration: 0.6, easing: 'easeInOutCubic' })
  const fadeOut = useTween<number>({ duration: 0.3, easing: 'easeInQuad' })

  const seq = useSequence([
    { tween: fadeIn,  from: 0,   to: 1   },  // fondu entrant
    { wait: 0.5 },                             // maintien 0,5s
    { tween: moveUp,  from: 0,   to: -80 },  // déplacement vers le haut
    { tween: fadeOut, from: 1,   to: 0   },  // fondu sortant
  ])

  onStart(() => {
    seq.play()
    seq.onComplete(() => console.log('intro terminée'))
  })
})
```

Types d'étapes :
- `{ tween: TweenHandle, from: T, to: T }` — joue le tween et avance à la fin
- `{ wait: number }` — attend `wait` secondes ; `{ wait: 0 }` attend la mise à jour suivante

Une étape peut aussi être une fonction, appelée sans argument. Rien ne démarre avant `play()`. `play()` relance depuis la première étape et `reset()` arrête, aussi depuis une étape ou `onComplete`. `pause()` arrête aussi : il n'y a pas de reprise. Une étape qui appelle `play()` sans attente ni tween avant elle relance à la mise à jour suivante. Une étape qui lève une erreur arrête la séquence.

Avec `{ repeat: true }`, la première étape suit la dernière, et `onComplete` s'exécute à la fin de chaque cycle. Un cycle sans temps de jeu s'exécute une fois par mise à jour. Le temps passé après la fin d'une attente compte pour l'attente suivante : un long motif ne dérive pas. Une étape tween efface ce reste : une attente après une étape tween compte à partir de la mise à jour qui termine le tween. [Temps et pause](/fr/essentials/time-and-pause#des-etapes-dans-l-ordre) montre un motif complet.

### API de séquence

| Méthode | Description |
|---|---|
| `seq.play()` | Démarre depuis l'étape 0 (redémarre si déjà en cours) |
| `seq.pause()` | Arrête à l'étape active (pas de reprise) |
| `seq.reset()` | Arrête et revient à l'étape 0 |
| `seq.onComplete(cb)` | Enregistre un callback déclenché quand toutes les étapes sont terminées, à chaque cycle avec `repeat` |

::: warning
Enregistrez `onComplete` sur la séquence, et non sur les tweens individuels. Appeler `seq.play()` efface les callbacks `onComplete` des tweens internes.
:::

## Chaîner les tweens

Mettez en file d'attente plusieurs segments avec `.to()` :

```ts
import { useTween } from '@gwenjs/core/tween'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

const AnimationSystem = defineSystem(() => {
  const position = useTween<Vec2>({ duration: 0.2 })

  onUpdate(() => {
    if (shouldStartAnimation && !position.playing) {
      position
        .play({ from: { x: 0, y: 0 }, to: { x: 100, y: 50 } })
        .to({ value: { x: 100, y: 100 }, duration: 0.3 })
        .to({ value: { x: 0, y: 100 }, duration: 0.2 })
    }
  })
})
```

Chaque appel à `.to()` met en file d'attente une animation de suivi. Lorsque le segment actuel se termine, le suivant commence automatiquement.

### Contrôler la lecture

```ts
const tween = useTween<number>({ duration: 1 })

onUpdate(() => {
  if (someCondition) {
    tween.pause()  // Geler à la valeur actuelle
  } else {
    tween.play({ from: 0, to: 1 })  // Reprendre ou démarrer
  }

  if (otherCondition) {
    tween.reset()  // Arrêter et réinitialiser à l'état initial
  }
})
```

### Rappels

Écoutez les jalons de l'animation :

```ts
const scale = useTween<number>({ duration: 0.3 })

scale.onComplete(() => {
  console.log('Animation de mise à l\'échelle terminée')
  actor.togglePhase()
})

scale.onLoop(() => {
  console.log('Itération bouclée commencée')
})
```

### Boucle et Yoyo

Répétez les animations indéfiniment ou inversez-les :

```ts
import { useTween } from '@gwenjs/core/tween'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

const BobbingSystem = defineSystem(() => {
  const bobbing = useTween<number>({
    duration: 1,
    loop: true,
    yoyo: true,  // Inverser la direction après chaque cycle
  })

  onUpdate(() => {
    if (!bobbing.playing) {
      bobbing.play({ from: 0, to: 1 })
    }
  })
})
```

Avec `loop: true` et `yoyo: true`, le tween rebondit d'avant en arrière : 0 → 1 → 0 → 1, etc.

## En pratique

### Animation d'apparition d'ennemi

Les ennemis changent d'échelle de 0 à 1 en 0,2 secondes lorsqu'ils sont générés :

```ts
import { usePrefab } from '@gwenjs/core/actor'
import { useEngine } from '@gwenjs/core'
import { useTween } from '@gwenjs/core/tween'
import { defineSystem, onUpdate } from '@gwenjs/core/system'
import { Scale } from './components'
import { EnemyPrefab } from './prefabs'

export const EnemySpawnSystem = defineSystem(() => {
  const engine = useEngine()
  const scale = useTween<number>({ duration: 0.2, easing: 'easeOut' })
  const enemies = usePrefab(EnemyPrefab)

  onUpdate(() => {
    if (shouldSpawns) {
      // `EnemyPrefab` a un `init` qui prend `{ x, y }`
      const id = enemies.spawn({ x: 100, y: 100 })
      if (!scale.playing) {
        scale.play({ from: 0, to: 1 })
      }
      engine.addComponent(id, Scale, { x: scale.value, y: scale.value })
    }
  })
})
```

### Fondu d'interface utilisateur

Faire disparaître progressivement un panneau de dialogue au démarrage d'une scène :

```ts
import { useTween } from '@gwenjs/core/tween'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

export const DialogSystem = defineSystem(() => {
  const alpha = useTween<number>({ duration: 0.4, easing: 'easeIn' })

  onUpdate(() => {
    if (!alpha.playing) {
      alpha.play({ from: 0, to: 1 })
    }
    
    dialogPanel.opacity = alpha.value
  })
})
```

## Sous le capot

### Annulation

Si vous avez besoin d'arrêter un tween tôt, appelez `reset()`. La fente n'est pas libérée automatiquement—les travaux futurs ajouteront des crochets de cycle de vie pour gérer le nettoyage.

### Dans le build

Le runtime des tweens n'est livré qu'avec un jeu qui peut lancer un tween : un module utilise `useTween` ou `useSequence`, atteint le service `tween:manager` (ou le peut, par un appel illisible pour le build), ou la config liste le module tween dans `modules`. Un easing seul ne compte pas. `features: { tweens: true }` garde le runtime dans chaque build. `features: { tweens: false }` le retire : `useTween`, `useSequence` ou le module listé font alors échouer le build, et un accès au service donne seulement un avertissement. Voir [Flags de build](/fr/advanced/build-flags).

## Résumé de l'API

| Fonction | Description |
|---|---|
| `useTween<T>(options)` | Créer un tween à l'intérieur d'un système ; renvoie un `TweenHandle<T>`, ou `null` si un pool `drop` est épuisé |
| `useSequence(steps, options?)` | Enchaîner des tweens, des étapes `{ wait }` et des fonctions dans l'ordre ; renvoie un `SequenceHandle` avec `play`, `pause`, `reset`, `onComplete` |
| `tween.play(segment)` | Démarrer l'animation de `from` à `to` sur `duration` |
| `tween.pause()` | Geler à la valeur actuelle (ne pas réinitialiser) |
| `tween.reset()` | Arrêter et réinitialiser à l'état initial |
| `tween.to(segment)` | Mettre en file d'attente une animation de suivi |
| `tween.onComplete(cb)` | Appelé lorsque le segment actuel se termine |
| `tween.onLoop(cb)` | Appelé à chaque fois que `loop: true` boucle |
| `tween.value` | Valeur actuellement interpolée (lecture seule) |
| `tween.playing` | Indique si l'animation est active (lecture seule) |

## Prochaines étapes

- **[Physique](/fr/physics/physics2d-composables)** — Animer les corps de physique avec des contraintes.
- **[Scènes](/fr/essentials/scenes)** — Apprenez à coordonner les animations sur plusieurs acteurs.
- **[Mode debug](/fr/advanced/debug-mode)** — Visualiser le minutage des tweens dans le profileur.
