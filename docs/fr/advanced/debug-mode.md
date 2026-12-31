---
title: Mode debug
description: Visualiser l'état du moteur, les colliseurs et les minutages de phase.
---

# Mode debug

Le mode debug active les diagnostics visuels et console pour comprendre ce qui se passe à l'intérieur du moteur. Un build de développement peut aussi dessiner les colliseurs 2D : voir [Superposition des colliseurs](#superposition-des-colliseurs). Les minutages par système (`frameMs`) sont dans [Introspection](#introspection).

## Activer le mode debug

### Debug global du moteur

Définissez `engine.debug: true` dans `gwen.config.ts` pour activer le mode debug global. Quand `logger.minLevel` est omis, cela abaisse le niveau minimum du logger du moteur à `debug`, donc `debug` et `info` sont livrés. Un `logger.minLevel` fixé l'emporte. Ceci ne tourne que si `__GWEN_DEV__` est aussi vrai :
- Vérifications sentinelles par frame
- Avertissements de timing de phase en cas de dépassement du budget de frame
- L'avertissement d'isolation (`isolated after …`)

```typescript
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  engine: {
    debug: true,
  },
})
```

### Debug de module

Les modules individuels peuvent aussi exposer leur propre option `debug`. Passez-la dans l'appel du module :

```typescript
import physics2d from '@gwenjs/physics2d/module'

export default defineConfig({
  modules: [physics2d({ debug: true })],
})
```

Cela active le rendu de débogage physique (superposition des formes de collision), indépendamment du flag de debug global du moteur.

## Les bases

Activez le mode debug dans votre configuration du moteur :

```ts
// gwen.config.ts
import physics2d from '@gwenjs/physics2d/module'

export default defineConfig({
  modules: [physics2d({ debug: true })],
})
```

Quand `debug: true` :
- La [superposition des colliseurs](#superposition-des-colliseurs) est montrée
- La journalisation détaillée est active
- La sentinelle de mémoire WASM n'est vérifiée que si `__GWEN_DEV__` est aussi vrai. Les tableaux de composants ne sont pas vérifiés aux bornes, et les ID d'entités ne sont pas vérifiés.

## Les erreurs sur la page {#errors-on-the-page}

Le serveur de développement montre un échec du jeu dans un bandeau en haut de la page, avec ou sans `engine.debug`.

- **Quoi :** un événement `error` ou `fatal` de core (code `CORE:…`) avec une valeur lancée, tout `fatal`, tout événement avec `showOnPage: true`, et un fichier qui lève pendant sa lecture. Les autres événements restent dans la console.
- **Où :** le genre et le nom de ce qui a échoué, le message, et le `file:line` de votre source. Chaque propriétaire a un seul message.
- **Propriétaire d'un événement `showOnPage: true` :** son `target`, sinon la portée qui exécute `emit` (une scène et son `onEnter`, un acteur, un système, un plugin). Sans propriétaire, sa `source` le titre, sinon son `code` : la même `source` et le même `code` le remplacent, un autre `code` en ajoute un, et une fois cliqué le même message reste fermé. Un hook de frame peut n'avoir aucun propriétaire : donnez `target`.
- **Un fichier qui lève pendant sa lecture :** au premier chargement, la prochaine sauvegarde recharge la page. Après une sauvegarde, le jeu continue avec son ancien code et la prochaine bonne sauvegarde s'applique. Chaque fichier qui lève a son propre message. Une erreur de syntaxe reste à l'overlay de Vite.
- **Un nom qu'un autre fichier n'a pas encore :** le fichier qui l'importe n'est pas appliqué, et le jeu continue avec son ancien code. La page et le terminal nomment le fichier : `[GWEN HMR] not applied <file> — <reason>`. Il est relu à chaque sauvegarde et chargé dès que le nom existe, sans autre sauvegarde. Il en va de même pour un fichier qui lève à cause d'un autre fichier. Le terminal écrit une raison une seule fois, et avec `server.hmr.overlay: false` il est seul à le faire. Le message part une fois le fichier appliqué. Fermé d'un clic, il reste fermé jusqu'à ce que ce fichier soit sauvegardé ou que la raison change. Un plugin local n'est relu que quand il est sauvegardé.
- **Disparaît :** après une bonne sauvegarde de ce qui a échoué, ou d'un fichier de sa pile qui s'exécute à nouveau, après un clic dessus, et sur `engine.stop()`. Le message d'une scène part aussi quand la scène redémarre bien sans lui. Une exception : quand un démarrage échoue et que le jeu revient à une scène du même nom, son message reste, aussi après une bonne sauvegarde, jusqu'au prochain bon démarrage par le navigateur, un clic ou `engine.stop()`. Un message `showOnPage: true` que le nouveau code émet encore reste. Un premier chargement cassé garde son message, et la prochaine sauvegarde recharge la page.
- **Couper :** un jeu avec son propre écran d'erreur met `server.hmr.overlay: false` : `vite: { server: { hmr: { overlay: false } } }` dans `gwen.config.ts`. Cela coupe aussi l'overlay de Vite. La console garde les erreurs. Un build de production n'a pas ce message.

## Superposition des colliseurs

Un build de développement dessine les colliseurs et les rayons `useRaycast` de `@gwenjs/physics2d` par-dessus le jeu, à travers ses caméras. Un build de production n'en contient rien.

- `physics2d({ debug: true })` la montre au démarrage. Sans lui, rien n'est dessiné tant que vous ne la montrez pas.
- La touche **F2** la montre et la cache. Une touche maintenue, avec un modificateur ou tapée dans un champ ne fait rien.
- Dans le code : `engine.tryInject("colliderOverlay")?.toggle()`. `toggle(true)` la montre, `toggle(false)` la cache, et `visible` lit l'état.
- Il lui faut `@gwenjs/physics2d` dans le jeu. Sans lui, F2 et `toggle()` ne font rien.
- **Bleu** : statique. **Vert** : dynamique. **Jaune** : cinématique. **Rouge** : endormi, corps dynamique seulement. **Magenta**, en tirets : capteur, quel que soit son corps.
- **Cyan** : chaque rayon `useRaycast` vivant à son dernier lancer, de son origine à son impact, ou jusqu'à `maxDist` sans impact. Un impact ajoute une croix et la normale. `castRay`, `castShape` et `useShapeCast` ne sont pas dessinés.
- Elle ne dessine que les colliseurs 2D et les rayons de `useRaycast` : les colliseurs à la pose du dernier pas, les rayons à leur dernier lancer.
- Il lui faut une caméra active. Sans elle, elle écrit `Colliders: no active camera`.

## Statistiques du moteur

Accédez aux données de performance par frame via `engine.getStats()` :

```typescript
const stats = engine.getStats()

console.log(stats.fps)              // FPS lissé à partir de la frame brute
console.log(stats.rawFrameTime)     // durée de frame en secondes, sans plafond ni timeScale
console.log(stats.deltaTime)        // dernier pas en secondes, après le plafond et timeScale
console.log(stats.frameCount)       // frames terminées
console.log(stats.entityCount)      // entités vivantes à cet appel
console.log(stats.budgetMs)         // budget de frame (1000 / targetFPS, 1000 / 60 quand il vaut 0)
console.log(stats.wasmMemoryBytes)  // octets de mémoire linéaire, ou undefined
console.log(stats.overBudget)       // présent seulement si __GWEN_DEV__ && debug

// Décomposition par phase (toutes en ms). Présente seulement si __GWEN_DEV__ et debug sont vrais.
const p = stats.phaseMs
if (p) {
  console.log(p.tick)       // engine:tick
  console.log(p.plugins)    // engine:before-update, y compris le pas physique et la synchro cinématique
  console.log(p.wasm)       // pas des modules WASM communautaires
  console.log(p.update)     // update_transforms et engine:update
  console.log(p.render)     // engine:after-update et engine:render
  console.log(p.afterTick)  // engine:afterTick
  console.log(p.total)      // toute la frame
}
```

Avec `physicsHz > 0`, une frame d'affichage peut exécuter plusieurs pas de simulation. `getStats()` additionne ces pas dans chaque champ de `phaseMs`. `total` couvre les pas et le passage de rendu. `frameCount` compte les pas. `engine:render` tourne une fois par frame d'affichage, donc `phaseMs.render` inclut ce seul passage.

> **Note :** Utilisez `engine.getStats()` — et non `engine.stats`. C'est un appel de méthode.

`phaseMs` est omis quand `debug` est éteint. Il n'y a pas de champ `physics`. Les champs sont `tick`, `plugins`, `wasm`, `update`, `render`, `afterTick` et `total`.

```ts run
import assert from "node:assert/strict";

const hasPhases = "phaseMs" in engine.getStats();
assert.equal(hasPhases, false);
```

## Introspection

### Lire le service

Un build de développement fournit le service `introspection` en lecture seule. Un build de production ne le fournit pas. On le lit avec `engine.tryInject("introspection")`, qui renvoie `undefined` en production. `engine.inject("introspection")` lève `CORE:PLUGIN_NOT_FOUND` dans ce cas. Les membres sont décrits dans le [contrat d'introspection](/fr/api/schema#contrat-d-introspection).

```ts run
import assert from "node:assert/strict";

const introspection = engine.tryInject("introspection");
assert.ok(introspection);
assert.equal(introspection.version, 2);
assert.equal(introspection.limits.maxPageSize, 1000);

const page = introspection.entities({ offset: 0, limit: 1000 });
assert.equal(page.available, true);
assert.equal(page.total, 0);
assert.deepEqual(page.items, []);

for (const request of [
  { offset: 0, limit: 0 },
  { offset: 0, limit: 1001 },
  { offset: -1, limit: 10 },
]) {
  assert.throws(() => introspection.entities(request), {
    code: "CORE:INTROSPECTION_PAGE_INVALID",
  });
}
```

### Ce que renvoie chaque membre

Le service est gelé, ainsi que chaque valeur qu'il renvoie. Rien ici ne modifie le moteur.

| Membre | Renvoie |
|---|---|
| `version` | Version du contrat, `2` pour ce contrat. |
| `limits` | Le `maxPageSize` en vigueur pour ce moteur. |
| `revisions` | Des compteurs. Comparez chacun avec la valeur lue la fois précédente. Sur un moteur neuf, le premier appel renvoie déjà `1` pour `systems`, `plugins`, `services`, `components` et `hooks`. |
| `snapshot` | Le moteur, sans les lignes d'entités. Les champs sont `state`, `frameCount`, `entityCount`, `debug`, `timing`, `scenes`, `components`, `systems`, `phases`, `plugins` et `services`. `entityCount` vaut `0` quand le moteur est en faute ou arrêté. |
| `entities` | Une page d'entités, éveillées et dormantes. Une entité dormante (un slot de pool rangé) est listée avec `dormant: true`. Une demande hors limites est une erreur. |
| `entity` | Une entité pour un id `bigint`, ou `undefined` quand cet id n'est pas une entité vivante porteuse d'un composant. Une entité dormante est renvoyée avec `dormant: true`. Il vaut `undefined` sur un moteur arrêté ou en faute, et pour un id hors de la plage 64 bits. Ne lance jamais. |
| `hooks` | Le nombre d'écouteurs sur le bus du moteur. L'écouteur `engine:stop` du moteur lui-même est compté. |

### Minutage des systèmes

`snapshot().timing` est égal à `debug` dans un build de développement. `systems[i].frameMs` (`beforeUpdate`, `update`, `afterUpdate`, `render`, `total`) et `lastRunFrame` ne sont présents que si `debug` vaut `true` et si le système a tourné dans un passage minuté. Seule la partie synchrone des handlers est minutée.

### Pagination des entités

`offset` est un entier sûr de `0` ou plus. `limit` est un entier sûr de `1` à `limits.maxPageSize`. La demande n'est jamais ramenée dans l'intervalle. Une mauvaise demande lève [`CORE:INTROSPECTION_PAGE_INVALID`](/fr/api/errors#core-introspection-page-invalid). Le message nomme le champ et la valeur. L'erreur porte `code`, plus `composable`, `hint` et `docsUrl`. Elle n'a pas de propriété `field` ni `value`, et le type exporté `GwenIntrospectionPageInvalid` n'y est pas attaché. Les contrôles se font dans l'ordre `page`, puis `offset`, puis `limit`. `available` vaut `false` quand l'état du moteur est `faulted`.

### Relever le plafond de page

`introspection.maxPageSize` est une option de `createEngine` et de `setupGwen`. Ce n'est pas un champ de `gwen.config.ts`. C'est un entier de `1` à `2_000_000`. Le défaut est `1000`. Une valeur hors de cet intervalle lève `CORE:INVALID_CONFIG`. Les builds de développement et de production la vérifient tous les deux.

```ts check
import type { GwenEngineOptions } from "@gwenjs/core";

export const options: GwenEngineOptions = {
  debug: true,
  introspection: { maxPageSize: 5000 },
};
```

### Lire le service depuis un plugin réservé au dev

Un plugin réservé au dev lit le service via `requires.services`. Déclarez-le avec `devOnly: true` dans `gwen.addPlugin` ; sans cela, un build de production n'a pas de fournisseur pour `introspection`. Voir [Plugins réservés au dev](/fr/kit/custom-module#plugins-reserves-au-dev).

```ts check
import { definePlugin } from "@gwenjs/kit/plugin";

export const DevSystemsPlugin = definePlugin(() => ({
  name: "dev-systems",
  requires: { services: ["introspection"] },
  setup(engine) {
    const introspection = engine.inject("introspection");
    if (introspection.version !== 2) return;
    const { systems, timing } = introspection.snapshot();
    for (const system of systems) {
      const ms = timing ? system.frameMs?.total : undefined;
      void [system.name, system.paused, ms];
    }
  },
}));
```

## Journalisation structurée

GWEN fournit un logger intégré via `createLogger(tag, options?)`. Niveaux de log : `debug` < `info` < `warn` < `error`. Le niveau minimum par défaut est `warn` : `debug` et `info` sont ignorés. Chaque entrée est remise aux providers passés. Le provider par défaut écrit sur la console. `providers: []` ne remet rien.

```typescript
import { createLogger } from '@gwenjs/core'

const logger = createLogger('MyPlugin', { minLevel: 'debug' })

logger.debug('initializing...')
logger.info('plugin started')
logger.warn('slow frame detected', { frameMs: 32 })
logger.error('unhandled error', { reason: 'load failed' })
```

Utilisez-le à l'intérieur d'un système avec accès au contexte d'initialisation :

```ts
import { createLogger, useEngine } from '@gwenjs/core'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

export const MySystem = defineSystem(function MySystem() {
  const engine = useEngine()
  const log = createLogger('game:my-system', { minLevel: 'info' })

  // Ceci s'exécute une fois pendant le setup
  log.info('System initialized')

  onUpdate(() => {
    if (someWarning) {
      log.warn('Unexpected state detected', { state: 'foo' })
    }
  })
})
```

### Niveaux de journalisation

`createLogger` garde les entrées au niveau de `minLevel` ou au-dessus. Le défaut est `warn`.

| Niveau | Quand il est remis | Utilisation |
|---|---|---|
| `debug` | `minLevel` vaut `debug` | Diagnostics détaillés |
| `info` | `minLevel` vaut `debug` ou `info` | Événements informationnels |
| `warn` | `minLevel` vaut `debug`, `info` ou `warn` | Conditions inattendues mais récupérables |
| `error` | Toujours, si `providers` n'est pas vide | Problèmes qui nécessitent une attention |

`log.debug()` ne fait rien tant que `minLevel` n'est pas `debug`.

### Providers personnalisés

Passez un provider pour envoyer les entrées ailleurs que sur la console :

```ts
import { createLogger } from '@gwenjs/core'
import type { GwenLogEntry } from '@gwenjs/schema'

const log = createLogger('app:core', {
  minLevel: 'debug',
  providers: [
    {
      handle(entry: GwenLogEntry) {
        console.log(`[${entry.level.toUpperCase()}] ${entry.tag}: ${entry.message}`)
        if (entry.payload) {
          console.table(entry.payload)
        }
        if (entry.level === 'error' && entry.tag !== undefined) {
          analytics.logError(entry.tag, entry.message, entry.payload)
        }
      },
    },
  ],
})

log.error('Critical issue', { userId: 123, errorCode: 'LOAD_FAILED' })
```

## Fonctionnalités conditionnelles

### Le debug reste éteint tant que vous ne le mettez pas

`engine.debug` vaut `false` par défaut. Le serveur de développement ne l'active pas.

`__GWEN_DEV__` est le drapeau de build. Sur un build, il suit le mode Vite, pas `NODE_ENV`. `vite build` (mode `production`) le met à `false`. `vite build --mode development` le met à `true` : un build de développement garde toutes les vérifications. Avec `vite` / `vite dev`, le serveur de développement met le drapeau à `true`, quel que soit `NODE_ENV`. `import.meta.env.DEV` de Vite suit `NODE_ENV`, et `vite build` met `NODE_ENV` à `production` par défaut quand il n'est pas défini : il reste `false` sur `vite build --mode development` ([Vite : NODE_ENV and Modes](https://vite.dev/guide/env-and-mode#node-env-and-modes)). Migration : `NODE_ENV=development vite build` (ou `NODE_ENV=development` dans `.env`) donne maintenant `false` ; passez `--mode development` à la place. Un mode autre que `development` (par exemple `staging`) donne `false`. `GWEN_DEV` de `virtual:gwen/env` a la même valeur que `__GWEN_DEV__`. Le minutage par frame et la sentinelle mémoire WASM ne tournent que si `__GWEN_DEV__` et `debug` sont vrais.

### Enregistrement de système conditionnel

Enregistrez les systèmes réservés au debug :

```ts
import { defineScene, useSystem } from '@gwenjs/core/scene'

export const GameScene = defineScene('game', () => {
  useSystem(GameplaySystem())
  if (__GWEN_DEV__) {
    useSystem(DebugVisualizationSystem())
    useSystem(PerformanceProfilingSystem())
  }
})
```

## En pratique

### Profiler un problème de performance

Vous avez remarqué des baisses de fréquence d'images. Le mode debug aide :

1. **Activez le mode debug :**
   ```ts
   debug: true
   ```

2. **Lisez `engine.getStats().phaseMs`.** Avec `debug` activé, les champs sont `tick`, `plugins`, `wasm`, `update`, `render`, `afterTick` et `total`.

3. **Vérifiez la journalisation du système :**
   ```ts
   const log = createLogger('game:physics', { minLevel: engine.debug ? 'debug' : 'warn' })
   onUpdate(() => {
     log.debug('Physics step', { bodyCount: physics.bodyCount() })
   })
   ```

4. **Analysez les journaux.** Vous découvrez que le nombre de corps passe de 10 à 200 quand les ennemis apparaissent, et les performances se dégradent.

5. **Correction :** Réduire le nombre de corps de physique actifs ou utiliser le partitionnement spatial.

### Validation des collisions

La [superposition des colliseurs](#superposition-des-colliseurs) aide à vérifier la géométrie de collision :

```ts
import { defineScene, useSystem } from '@gwenjs/core/scene'

export const TestScene = defineScene('test', () => {
  useSystem(ColliderTestSystem())
})

// Dans le système de test, créez les entités comme d'habitude.
// Avec physics2d({ debug: true }), leurs colliseurs sont dessinés.
```

### Filtrage des journaux lors des tests

Passez un provider de capture :

```ts
import { createLogger } from '@gwenjs/core'
import type { GwenLogEntry } from '@gwenjs/schema'
import { describe, it, expect } from 'vitest'

describe('MySystem', () => {
  it('logs initialization', () => {
    const messages: string[] = []
    const log = createLogger('test:system', {
      minLevel: 'info',
      providers: [
        {
          handle(entry: GwenLogEntry) {
            messages.push(entry.message)
          },
        },
      ],
    })

    log.info('System initialized')

    expect(messages).toContain('System initialized')
  })
})
```

## Sous le capot

### Impact sur les performances

Les builds de production (`__GWEN_DEV__ === false`) retirent les avertissements réservés au dev et l'instrumentation par frame, même si `debug` vaut `true`. Quand `logger.minLevel` est omis, les logs `debug` et `info` suivent toujours `engine.debug`. Un `logger.minLevel` fixé l'emporte.

### Vérifications de sentinelle

Quand `__GWEN_DEV__` et `debug: true`, GWEN vérifie la sentinelle de mémoire WASM après chaque frame. Il ne vérifie pas les bornes des tableaux de composants et il ne vérifie pas que les ID d'entités existent. Cette vérification est absente des builds de production.

## Résumé de l'API

| Fonction | Description |
|---|---|
| `defineConfig({ debug })` | Activer/désactiver le mode debug |
| `createLogger(tag, options?)` | Créer un journal. `minLevel` par défaut : `warn`. Provider par défaut : la console. |
| `logger.debug(msg, payload?)` | Remis quand `minLevel` vaut `debug` |
| `logger.info(msg, payload?)` | Remis quand `minLevel` vaut `debug` ou `info` |
| `logger.warn(msg, payload?)` | Remis quand `minLevel` autorise `warn` |
| `logger.error(msg, payload?)` | Remis quand `minLevel` autorise `error` |
| `logger.child(tag, entityId?)` | Enfant qui partage les providers, le niveau minimum et le getter de frame |
| `options.providers` | Objets avec `handle(entry)`. `[]` ne remet rien. |
| `__GWEN_DEV__` | Drapeau de build. `true` en dev, `false` en production |
| `engine.tryInject("introspection")` | Service réservé au dev. `undefined` en production. |
| `introspection.entities(page)` | Une page d'entités. La demande n'est jamais ramenée dans l'intervalle. |
| `introspection.maxPageSize` | Option de `createEngine` et de `setupGwen`. Pas un champ de `gwen.config.ts`. |

## Prochaines étapes

- **[Contrat d'introspection](/fr/api/schema#contrat-d-introspection)** — Le service `introspection` réservé au dev et son plafond de page.
- **[Détection de leaks d'acteurs](/fr/advanced/actor-leak-detection)** — Détecter la croissance non bornée d'acteurs avec `watchActorLeaks`.
- **[Bus d'erreurs](/fr/advanced/error-bus)** — Gestion structurée des erreurs aux côtés de la journalisation.
- **[Systèmes](/fr/essentials/systems)** — Écrire des systèmes qui se connectent et se profilent efficacement.
