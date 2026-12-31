---
title: Dépendances d'acteurs imbriqués
description: Comment GWEN enregistre automatiquement les plugins d'acteurs enfants déclarés dans un factory defineActor(), et comment agir sans Vite.
---

# Dépendances d'acteurs imbriqués

Quand un acteur gère d'autres acteurs — un `BulletManagerActor` qui spawn des
`BulletActor`, par exemple — `useActor()` est appelé dans le corps du factory :

```ts
import { useHook } from '@gwenjs/core'

export const BulletManagerActor = defineActor(BulletManagerPrefab, () => {
  const bullet = useActor(BulletActor)  // ← dépendance sur BulletActor

  useHook('player:shoot', (x, y) => {
    bullet.spawn({ x, y })
  })

  return {}
})
```

Sans traitement particulier, le plugin de `BulletActor` ne serait jamais
installé : `useActor()` dans un factory d'acteur s'exécute au moment du
**spawn** (dans `onEnter`), après la fermeture du contexte de scène. Appeler
`bullet.spawn()` lèverait alors une erreur `CORE:ACTOR_PLUGIN_NOT_READY`.

## Résolution automatique avec `@gwenjs/vite`

Quand `@gwenjs/vite` est configuré (via `gwen()` ou `gwenVitePlugin()`), cela est géré
automatiquement à la compilation. Le plugin Vite analyse statiquement chaque
factory `defineActor` et injecte la liste des acteurs imbriqués dans le plugin résultant.

Hors Vite (tests), déclarez la même liste avec l'option publique `deps` :

```ts
// L'option publique `deps` déclare la même liste à la main.
// Utilisez-la dans les tests, où le transform Vite n'est pas actif :
export const BulletManagerActor = defineActor(BulletManagerPrefab, () => {
  const bullet = useActor(BulletActor)
  // ...
  return {}
}, { deps: [BulletActor] })
```

Au runtime, quand `useActor(BulletManagerActor)` est appelé dans un factory de
scène, GWEN lit cette liste et enregistre également le plugin de `BulletActor` —
avant le bootstrap de la scène.

**Aucun changement de code n'est nécessaire.** Déclarez simplement
`BulletManagerActor` dans la scène comme d'habitude :

```ts
export const GameScene = defineScene('game', () => {
  const manager = useActor(BulletManagerActor)  // BulletActor enregistré automatiquement
  // ✅ Inutile d'écrire aussi : useActor(BulletActor)

  onEnter(() => manager.spawnOnce())
  onExit(() => manager.despawnAll())
})
```

## Limitations

### Les appels `useActor` dynamiques ne sont pas détectés

Le transform ne reconnaît que les arguments **identifiants statiques**. Pour
les valeurs dynamiques, vous devez déclarer la dépendance manuellement dans la
scène :

```ts
// ❌ Non détecté — déclarez BulletActor dans la scène manuellement
const actor = useActor(list[index])

// ✅ Détecté
const bullet = useActor(BulletActor)
```

### Une liaison locale, ou une liaison déclarée plus bas, fait échouer le build

`useActor(Y)` fait échouer le build avec `VITE:TRANSFORM_UNSUPPORTED` quand `Y` n'est pas une liaison de portée module (paramètre de factory ou liaison locale), ou quand `Y` est un `const`, un `let`, un `var` ou une `class` déclaré après l'acteur. Un import ou une déclaration de fonction est accepté. Déclarez `Y` à la portée du module, au-dessus de l'acteur, ou listez-le avec l'option `deps`.

### Votre option `deps` passe en premier

Le transform écrit sa liste dans l'option `deps` de l'appel `defineActor`. Quand vous passez déjà `deps`, dans l'appel ou par une variable, vos acteurs viennent en premier et ceux trouvés dans le factory suivent, sans doublon. Quand l'appel lui-même écrit une clé `deps`, un `useActor(Y)` impossible à lister (liaison locale, paramètre, déclaration plus bas) est ignoré et ne fait pas échouer le build. Un factory écrit entre parenthèses se construit de la même façon : un tel nom y est aussi ignoré. Une liste de dépendances affectée à la main dans le module est laissée telle quelle.

### Sans `@gwenjs/vite`

Dans les environnements sans le transform Vite (scripts Node.js purs, setups
de test non-Vite), la liste n'est jamais injectée. Déclarez explicitement tous
les acteurs requis dans le factory de scène :

```ts
export const GameScene = defineScene('game', () => {
  useActor(BulletManagerActor)
  useActor(BulletActor)  // ← déclaration explicite sans le transform Vite
  // ...
})
```

### Dépendances transitives au-delà de la profondeur 1

Si `A` dépend de `B` qui dépend de `C`, et que seul `A` est déclaré dans la
scène, `B` est auto-enregistré mais pas `C`. Déclarez `A` et `B` dans la
scène, ou ajoutez un `useActor(C)` explicite.

## Patron acteur-gestionnaire

Cette fonctionnalité est conçue pour le **patron acteur-gestionnaire** : un
acteur singleton léger dont le seul rôle est d'écouter des événements et de
spawner/despawner d'autres acteurs. Le gestionnaire est l'interface publique ;
l'acteur géré est un détail d'implémentation.

```ts
// actors/laser-manager.ts
export const LaserManagerActor = defineActor(LaserManagerPrefab, () => {
  const laser = useActor(LaserActor)  // LaserActor enregistré automatiquement

  useHook('player:shoot', (x, y) => laser.spawn({ x, y }))

  return {}
})

// scenes/game.ts — déclarez uniquement le gestionnaire
export const GameScene = defineScene('game', () => {
  const manager = useActor(LaserManagerActor)

  onEnter(() => manager.spawnOnce())
  onExit(() => manager.despawnAll())
})
```
