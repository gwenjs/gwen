---
title: Bus d'erreurs
description: Signalement d'erreurs structuré et non fatal dans tout le moteur.
---

# Bus d'erreurs

Le bus d'erreurs de GWEN fournit un moyen structuré pour le moteur, les plugins et le code du jeu d'émettre et de gérer les erreurs avec élégance. Au lieu de lancer des exceptions (qui arrêtent le jeu), les erreurs sont émises comme des événements que votre code peut écouter et sur lesquels il peut agir—gardant le jeu en cours d'exécution même en cas de problème.

Un `GwenError` lancé suit une seule grammaire : `[where] what`, puis `Fix:` quand un hint de dev est posé, puis `See <docsUrl> (<code>)`. `where` est le nom du composable, ou `GWEN`. Comparez `code`, pas la phrase.

Un appel physics2d que vous faites vous-même lève un `GwenWasmError`. `code` est `PHYSICS2D:*` et `exportName` est l'export WASM. Attrapez cet appel.

Un appel physics3d que vous faites vous-même fait de même : il lève un `GwenWasmError` avec un `code` `PHYSICS3D:*`. Voir [Erreurs](/fr/api/physics3d#erreurs).

`physics_step` et `physics3d_step` tournent dans `engine:before-update`. Un pas refusé est isolé : la frame continue, et `engine.errors` reçoit une erreur de hook. Le `code` de l'événement est `CORE:FRAME_LOOP_ERROR` et `error` est le `GwenWasmError`.

Un piège lève `GwenWasmPanicError` et empoisonne le pont. Le `code` sur le bus est `CORE:WASM_PANIC`.

## Les bases

Accédez au bus d'erreurs via le moteur :

```ts
import { defineSystem } from '@gwenjs/core/system'
import { useEngine } from '@gwenjs/core'

export const ErrorHandlingSystem = defineSystem(() => {
  const engine = useEngine()

  // Écoutez les erreurs émises par le moteur ou les plugins
  engine.errors.on((error) => {
    console.warn(`[${error.level}] ${error.code}: ${error.message}`)

    if (error.level === 'fatal') {
      // Effectuer le nettoyage ou afficher un écran d'erreur
      showErrorDialog(error.message)
    }
  })
})
```

Le bus d'erreurs émet des événements avec une structure cohérente :

```ts
interface ErrorEvent {
  level: 'fatal' | 'error' | 'warning' | 'info' | 'verbose'
  code: string           // par exemple, 'CORE:FRAME_LOOP_ERROR'
  message: string        // Description lisible
  source?: string        // Quel plugin a émis ceci
  error?: unknown        // L'objet Error sous-jacent, le cas échéant
  context?: Record<string, unknown>  // Données de débogage supplémentaires
}
```

## Écoute des erreurs

Enregistrez un gestionnaire qui reçoit tous les événements d'erreur :

```ts
engine.errors.on((event) => {
  if (event.code === 'GAME:ASSET_MISSING') {
    // Gérer un code émis par votre jeu
    reloadAsset()
  }

  if (event.level === 'error') {
    // Journaliser vers le service de télémétrie
    analytics.logError(event.code, event.context)
  }
})
```

### Codes d'erreur de base

Le moteur émet des erreurs en utilisant `CoreErrorCodes` :

```ts
import { CoreErrorCodes } from '@gwenjs/core'

// Codes disponibles :
CoreErrorCodes.FRAME_LOOP_ERROR     // Erreur lors de l'avancement d'une frame
CoreErrorCodes.PLUGIN_SETUP_ERROR   // Le plugin a levé une exception dans engine.use()
CoreErrorCodes.PLUGIN_RUNTIME_ERROR // Le plugin a levé une exception dans un callback de frame
CoreErrorCodes.WASM_LOAD_ERROR      // Échec du chargement du module WASM
CoreErrorCodes.WASM_TIMEOUT         // Le module WASM n'a pas initialisé à temps
CoreErrorCodes.WASM_PANIC           // Panic Rust propagé depuis le WASM
CoreErrorCodes.WASM_NOT_INITIALIZED // engine.start() avant que le bridge soit actif
```

`CORE:STORAGE_INCONSISTENT` signifie que le stockage des composants a cassé un invariant qu'un appel normal ne peut pas construire (un slot qui vise un chunk ou une ligne absente, une lane disparue, un compte au-dessus de la longueur, une entité déplacée sans slot). Une entité morte, une génération périmée et un composant absent ne sont pas ce code. C'est un bug du moteur : signalez-le. L'erreur Rust porte un numéro `site` stable. Un moteur en cours d'exécution passe à `faulted`.

`CORE:QUERY_PER_ENTITY_PATH` est un avertissement réservé au développement, émis sur `engine.errors`. Il n'est ni levé, ni fatal. Il est émis une fois par moteur et par api pendant `engine:before-update`, `engine:update` ou `engine:after-update`, depuis un système ou depuis le hook de mise à jour d'un plugin. La seconde api, à côté de `Query.each`, est `useComponent`, sous ses deux formes. Deprecated: `createLiveQuery` est une troisième api, journalisée quand son résultat est itéré.

`CORE:QUERY_INVALID` a deux origines et reste un seul code. Rust : le stockage des chunks a rejeté une liste de types vide ou un handle inconnu. TypeScript : une query utilisée après libération ou après l'arrêt du moteur, un chunk utilisé après son pas de boucle, ou `entityId(row)` en dehors de `[0, count)`.

Les plugins définissent leurs propres codes d'erreur en suivant le même modèle : `'PLUGIN_NAME:ERROR_TYPE'`.

## Sur la page en développement {#errors-on-the-page}

Le serveur de développement montre aussi sur la page les erreurs `CORE:` qui portent une valeur lancée, et tout `fatal`. Voir [Les erreurs sur la page](/fr/advanced/debug-mode#errors-on-the-page). `server.hmr.overlay: false` le coupe.

Un paquet demande son propre message avec `showOnPage`, quel que soit le `level`. Cela ne fait rien dans un build de production.

```ts
engine.errors.emit({
  level: "warning",
  code: "GAME:BAD_LEVEL",
  message: "le niveau 1 n'a pas de point de départ\najoutez-en un dans ses données",
  error: new Error(), // sa pile donne le file:line ; sans `error`, pas de lieu
  showOnPage: true,
});
```

Le message appartient à `target`, sinon à la portée qui exécute `emit` ; sans les deux, sa `source` et son `code` le nomment. Il part après une bonne sauvegarde de son propriétaire, un clic, ou `engine.stop()`. Voir [Les erreurs sur la page](/fr/advanced/debug-mode#errors-on-the-page).

## Émission d'erreurs

Les plugins et le code du jeu peuvent émettre des erreurs structurées au lieu de lancer :

```ts
import { defineSystem } from '@gwenjs/core/system'
import { useEngine } from '@gwenjs/core'

export const CustomSystem = defineSystem(() => {
  const engine = useEngine()

  onUpdate(() => {
    if (invalidState) {
      engine.errors.emit({
        level: 'warning',
        code: 'GAME:INVALID_STATE',
        message: 'Entity has conflicting components',
        source: 'game:validation',
        context: {
          entityId: entity.id,
          components: ['Health', 'DeadTag'],
        }
      })
    }
  })
})
```

En émettant au lieu de lancer :
- La boucle de jeu continue sans interruption
- Les autres systèmes se mettent toujours à jour
- Les gestionnaires peuvent décider comment répondre (journaliser, alerter, récupérer)
- Plusieurs erreurs peuvent s'accumuler et être signalées ensemble

## Pourquoi ne pas lancer ?

Lancer des exceptions arrête immédiatement le jeu. Dans un jeu en direct, cela signifie :
- Les joueurs voient un écran figé
- Aucune récupération n'est possible
- La télémétrie est perdue

Avec le bus d'erreurs :
- Le jeu reste réactif
- Votre gestionnaire d'erreurs peut tenter une récupération (redémarrer un sous-système, recharger une scène)
- Les événements d'erreur sont structurés pour la télémétrie (Sentry, Datadog, analyses personnalisées)
- Les joueurs reçoivent un message d'erreur utile, pas un plantage

## En pratique

### Un appel que vous faites lève une erreur

Il n'y a pas d'événement `PHYSICS:STEP_FAILED` ni `PHYSICS:INVALID_SHAPE`. Attrapez l'appel que vous avez fait. Le plugin ne recopie pas cette exception sur le bus.

```ts
import { GwenWasmError } from '@gwenjs/core'
import { usePhysics2D } from '@gwenjs/physics2d'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

export const PathSystem = defineSystem(() => {
  const physics = usePhysics2D()

  onUpdate(() => {
    try {
      physics.findPath({ x: 0, y: 0 }, { x: 10, y: 0 })
    } catch (err) {
      if (err instanceof GwenWasmError && err.code === 'PHYSICS2D:INVALID_PATH_REQUEST') {
        // Récupérez ici. L'exception de cet appel n'est pas un événement du bus.
      }
    }
  })
})
```

### Le pas physique est une erreur de hook

`physics_step` n'est pas un appel que vous faites. Il tourne dans `engine:before-update`. Un pas refusé est isolé : la frame continue, et `engine.errors` reçoit l'erreur de hook. `event.code` vaut `CORE:FRAME_LOOP_ERROR`. `event.error` est le `GwenWasmError` (`PHYSICS2D:*`, `exportName` `physics_step`). `event.context.hook` vaut `engine:before-update`.

Un piège est un `GwenWasmPanicError`. Le pont est empoisonné. Le `code` sur le bus est `CORE:WASM_PANIC`.

`PHYSICS2D:INVALID_QUERY` est une coordonnée qui n'est pas finie ou qui est en dehors de ±1e7, ou une demi-étendue ou un rayon qui n'est pas fini, négatif, ou au-dessus de 1e7. `PHYSICS2D:INVALID_STEP_DELTA` est un `delta` de pas qui n'est pas fini, ou qui sort de 0 à 1. Le monde ne change pas. Un corps qui quitte le monde pendant le jeu n'est pas une de ces erreurs. Le plugin émet `physics2d:body-disabled` avec `{ entity, reason }`, où `reason` vaut `non-finite`, `out-of-bounds` ou `velocity`.

`PHYSICS3D:INVALID_QUERY` est une coordonnée de rayon ou de point qui n'est pas finie ou qui sort de ±1e7, une direction qui n'est pas finie ou qui est nulle, ou une distance max qui n'est pas finie ou qui est négative. La pose ou la taille d'un shape cast utilise `PHYSICS3D:INVALID_COLLIDER`. `PHYSICS3D:INVALID_STEP_DELTA` est un `delta` de pas qui n'est pas fini, ou qui sort de 0 à 1. Le monde ne change pas. Un corps qui quitte le monde pendant le jeu n'est pas une de ces erreurs. Le plugin émet `physics3d:body-disabled` avec `{ entity, reason }`, où `reason` vaut `non-finite`, `out-of-bounds` ou `velocity`. Un sommet de maillage est refusé au-dessus de 1e9 par `trimesh_builder` (`crates/gwen-core/src/physics3d/world.rs`, via `check_collider_coordinate`). `decoded_mesh_is_valid` applique ce plafond sur `load_bvh_collider`. parry3d-0.31.1 `query/point/point_composite_shape.rs` (`impl PointQuery for TriMesh`) renvoie un point quand la projection est absente (`point_projection_on_a_large_mesh_does_not_panic`). Les cas `mesh pose fixed 1e19 1m`, `mesh pose fixed 1e19 cap`, `mesh pose fixed 1e30 1m`, `mesh pose fixed 1e30 cap`, `mesh pose fixed max 1m`, `mesh pose fixed max cap`, `mesh pose kinematic 1e19 1m` et `mesh pose kinematic 1e19 cap` (`physics3d_float_probe.rs`) utilisent une pose jusqu'à `f32::MAX` et ne paniquent pas. Le plafond du point de requête, ±1e7, est un garde-fou d'entrée séparé.

```ts
engine.errors.on((event) => {
  if (event.context?.hook !== 'engine:before-update') return
  const cause = event.error
  if (cause instanceof GwenWasmError && cause.exportName === 'physics_step') {
    // Le pas a été refusé. La frame a tout de même fini ce hook.
  }
})
```

### Télémétrie des erreurs

Transmettre les erreurs à votre backend d'analyses :

```ts
import { defineSystem } from '@gwenjs/core/system'
import { useEngine } from '@gwenjs/core'

export const TelemetrySystem = defineSystem(() => {
  const engine = useEngine()

  engine.errors.on((event) => {
    // Signaler uniquement les erreurs et au-dessus
    if (['error', 'fatal'].includes(event.level)) {
      fetch('/api/errors', {
        method: 'POST',
        body: JSON.stringify({
          timestamp: Date.now(),
          code: event.code,
          message: event.message,
          level: event.level,
          context: event.context,
          stacktrace: event.error instanceof Error
            ? event.error.stack
            : undefined
        })
      })
    }
  })
})
```

### Récupération d'erreur fatale

Lorsqu'une erreur fatale se produit, affichez un dialogue d'erreur et rechargez éventuellement :

```ts
engine.errors.on((event) => {
  if (event.level === 'fatal') {
    showErrorDialog({
      title: 'Game Error',
      message: event.message,
      code: event.code,
      onRetry: () => location.reload(),
      onMenu: () => loadScene('MainMenu')
    })
  }
})
```

## Sous le capot

### Niveaux d'erreur

- **`verbose`** — Diagnostics extrêmement détaillés (uniquement dans les versions de débogage)
- **`info`** — Événements informationnels (par exemple, « Physique initialisée avec 42 corps »)
- **`warning`** — Quelque chose d'inattendu mais récupérable
- **`error`** — Un problème qui nécessite une attention
- **`fatal`** — Le moteur passe à `faulted` et la boucle s'arrête. `stop()` n'est pas appelé. Créez un nouveau moteur.

Dans un build de développement, le journal d'un événement `error` ou `fatal` porte aussi la valeur levée, donc sa pile, et la `source` de l'événement, par exemple `scene:menu` pour un throw dans `onEnter`. Un fournisseur de logs personnalisé les lit dans `payload`. Un build de production ne journalise que le `code`.

### Gestionnaire d'erreur fatale

Enregistrez un rappel qui s'exécute après chaque gestionnaire `on` quand le niveau est `fatal` :

```ts
engine.errors.onFatal(() => {
  // Nettoyage : sauvegarder l'état du jeu, se déconnecter du serveur, etc.
  saveGameState()
  disconnectNetwork()
})
```

`emit` exécute d'abord chaque gestionnaire `on`, puis chaque rappel `onFatal`. Les deux s'exécutent de façon synchrone dans `emit`. Une exception dans un gestionnaire est capturée. Les autres gestionnaires s'exécutent quand même, et la boucle de frames continue.

Un bus personnalisé passé via `errorBus` doit implémenter `on()` et `onFatal()`. Le moteur appelle `on()` pour journaliser et isoler. `onFatal()` fait passer un moteur non terminal à `faulted` et n'appelle pas `stop()`. Le moteur s'abonne dans le constructeur. `stop()` se désabonne. `start()` après `stop()` est rejeté : créez un nouveau moteur. `stop()` restaure aussi `emit` quand le moteur l'a enveloppé, pour que `engine:error` parte après les gestionnaires `on`.

### Installation

`createEngine()` appelle `install()` quand `window` existe. Vous n'avez pas à l'appeler vous-même.

`install()` attache `window.onerror` et `unhandledrejection`, et transmet ces échecs au bus. Il renvoie une fonction qui retire ces gestionnaires. `stop()` appelle cette fonction.

## Résumé de l'API

| Méthode | Description |
|---|---|
| `engine.errors.emit(event)` | Émettre un événement d'erreur structuré. Les gestionnaires `on` passent d'abord, puis `onFatal` si l'événement est fatal. Une exception de gestionnaire est capturée. |
| `engine.errors.on(handler)` | Enregistrer un écouteur. Obligatoire sur chaque bus, y compris un `errorBus` personnalisé. |
| `engine.errors.onFatal(cb)` | Exécuter le nettoyage après les gestionnaires `on` quand le niveau est `fatal` |
| `engine.errors.install?.()` | Installer les gestionnaires globaux. `createEngine()` le fait quand `window` existe. |

## Prochaines étapes

- **[Mode debug](/fr/advanced/debug-mode)** — Drapeau de debug du moteur et journalisation.
- **[Journalisation](/fr/advanced/debug-mode)** — Utilisez la journalisation structurée aux côtés du signalement d'erreurs.
- **[Architecture](/fr/essentials/architecture)** — Comprendre comment la récupération d'erreurs s'intègre dans la conception du système.
