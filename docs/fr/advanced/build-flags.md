---
title: Flags de build
description: La clé features de gwen.config.ts, la table des flags du moteur, les règles de scan et les erreurs d'un mauvais réglage.
---

# Flags de build

Un flag de build retire une partie du moteur de votre bundle quand votre jeu ne l'utilise pas. GWEN décide chaque flag à partir de votre code, donc vous en réglez rarement un à la main.

## La clé features

`features` est une clé typée de `gwen.config.ts`. Chaque nom est un flag du moteur, ou un flag qu'un module déclare.

```ts
// gwen.config.ts
export default defineConfig({
  features: { sceneHistory: true, hiddenHold: false },
});
```

- Absent : le build décide d'après le code et les modules qu'il embarque.
- `true` : le flag est toujours dans le build.
- `false` : le flag n'est jamais dans le build. Un usage du flag est une erreur de build.

Un nom inconnu donne `APP:CONFIG_INVALID`. Deux modules en désaccord sur un build du cœur, ou qui partagent une `configKey`, donnent `APP:CONFIG_CONFLICT`. Dans le serveur de dev, un flag est actif sauf si la config dit `false`.

## Table des flags

| Flag | Activé par | Coût |
|---|---|---|
| `scenes` | tout `defineScene`, un dossier `src/scenes`, ou toute fonctionnalité de scène | non chiffré |
| `sceneNavigation` | un usage du navigateur, comme `useScenes()` | non chiffré |
| `sceneStack` | l'option `overlay` de `defineScene` | +745 gzip (scene-lean) |
| `sceneKeepAlive` | l'option `keepAlive` de `defineScene` | +1364 gzip (scene-lean) |
| `sceneGuards` | l'option `canEnter` de `defineScene` | +304 gzip (scene-lean) |
| `scenePreload` | l'option `preload`, ou un appel de `onPreload` | +646 gzip |
| `sceneHistory` | `push` ou `back` sur un navigateur | +467 gzip |
| `simulationHold` | le nom `holdSimulation` ; forcé par `hiddenHold` et par `scenes` | non chiffré |
| `hiddenHold` | la config seule : actif par défaut, `false` le désactive | −164 gzip quand désactivé |
| `prefabInit` | l'option `init` sur `definePrefab` | +506 gzip (un acteur qui spawne) |
| `actorWithoutPrefab` | un `defineActor` qui n'a pas, ou peut ne pas avoir, de prefab | +455 gzip (un jeu qui utilise cette forme) |
| `actorPlace3d` | `spawn`, `acquire`, `placeActor` ou `useChildren().add` avec un placement dont `at` a, ou peut avoir, trois nombres | +590 gzip (un jeu qui utilise cette forme) |
| `zones` | l'import de `@gwenjs/core/zone` | aucun code de zone sans l'import |
| `tweens` | l'import de `useTween` ou `useSequence` depuis `@gwenjs/core/tween` ou `#gwen/tween`, ou `modules: [tween()]` ; en cas de doute, le service `"tween:manager"` | −2083 gzip quand désactivé |
| `physics3dMeshWorker` | l'import de `useMeshCollider` depuis `@gwenjs/physics3d` ; dans le doute, `usePhysics3D` ou le service `"physics3d"` | −5907 gzip quand désactivé, et pas de second fichier WASM |

Les coûts sont des octets gzip. Les lignes `scenePreload`, `sceneHistory` et `hiddenHold` sont mesurées sur l'exemple `hello-light`. Les lignes `sceneStack`, `sceneKeepAlive` et `sceneGuards` sont mesurées sur la fixture `scene-lean` : le build avec tous les flags actifs moins le build avec ce flag désactivé. La ligne `prefabInit` est mesurée de la même façon sur une scène qui spawne un acteur avec `useActor` : le build avec `features: { prefabInit: true }` moins le build par défaut. La ligne `tweens`, un flag du module tween, est mesurée sur l'exemple `hello-3d` : le build par défaut contre le build avec `features: { tweens: true }`. La ligne `physics3dMeshWorker`, un flag du module physics3d, est mesurée sur l'exemple `hello-3d`. La ligne `actorWithoutPrefab` est mesurée sur l'exemple `hello-3d` avec son seul acteur écrit sans prefab. La ligne `actorPlace3d` est mesurée sur l'exemple `hello-3d` avec son seul acteur écrit sans prefab : le build avec `features: { actorPlace3d: true }` moins le build par défaut. Sans acteur sans prefab dans le jeu, ce flag n'ajoute rien. Un flag sans nombre n'a pas de coût mesuré à citer.

Quand `physics3dMeshWorker` est désactivé, aucun worker ne construit les gros maillages : un maillage de 500 triangles ou plus reçu par le service de physique est construit tout de suite sur le thread principal, comme un petit, et un `.bin` pré-calculé se charge toujours. Un jeu qui importe `preloadMeshCollider` garde le fichier du worker.

Il n'y a pas de flag de scope. Le chemin léger d'un jeu à une seule scène est le build avec `sceneNavigation` désactivé.

Une erreur codée en production quand un flag est désactivé coûte +241 gzip.

## Les trois règles

1. Un usage douteux active le flag, avec une note de build seulement quand vous pouvez agir : seulement quand le build ne peut pas lire quelque chose dans votre propre code, comme des options dans une variable, un spread, une clé calculée ou une fonction utilisée comme valeur. La note donne le fichier, la ligne et la raison. Il n'y en a pas pour un doute dans `node_modules/` ou dans un module virtuel, pour un service dont vous écrivez la clé, comme `useService("x")`, pour un import qu'un module marque `doubt`, pour une règle `method` d'un module (un nom de méthode, sur n'importe quel objet), ni pour une fonctionnalité que votre config met à `true`. Un paquet lié compte comme votre propre code. Avec `engine.debug: true` dans `gwen.config.ts`, ou `gwen({ debug: true })`, le build affiche une note par fonctionnalité douteuse et par fichier, tous ces cas compris, sauf une fonctionnalité mise à `true`.
2. `features.x: false` avec un usage est une erreur de build avec le fichier et la ligne : `VITE:FEATURE_OFF`. Elle se déclenche en dev et en build. Un usage dans un plugin lié est signalé en dev et en build. Un usage dans un plugin pré-bundlé n'est signalé que par le build. Sous `false`, un usage illisible par le build donne un avertissement avec fichier et ligne : le code est retiré, le build passe. Pour `x[name](…)` d'une règle `method`, il n'y a pas d'avertissement : `engine.debug: true` le liste.
3. Un chemin désactivé atteint à l'exécution lève en dev et en prod : `CORE:FEATURE_DISABLED`.

Dans un paquet installé, un usage ne compte que si le jeu atteint la fonction qui le contient : le code exécuté au chargement du module, et ce que votre code, ou une fonction vivante, en prend. Quand le build ne peut pas trancher, comme avec `eval`, CommonJS, `treeshake: false` ou `treeshake.annotations: false`, tout le module compte, comme le dit la règle 1. Sous `false`, un usage que le jeu n'atteint pas n'est donc ni une erreur ni un avertissement dans un build, mais le serveur de dev le refuse toujours dans un paquet lié.

Un nom qu'un import renomme, comme `useService as l` dans un paquet construit, ne compte que là où il désigne cet import : un paramètre ou une variable locale de même nom n'active rien. Quand le build ne peut pas trancher, la règle 1 s'applique.

Une option ne compte que comme troisième argument d'un appel qui se résout en `defineScene`. Un simple nom de propriété n'est jamais un usage.

## Erreurs

| Code | Quand |
|---|---|
| `VITE:FEATURE_OFF` | Une fonctionnalité mise à `false` est encore utilisée. Voir [VITE:FEATURE_OFF](/fr/api/errors#vite-feature-off). |
| `CORE:FEATURE_DISABLED` | Un chemin désactivé est atteint à l'exécution. Voir [CORE:FEATURE_DISABLED](/fr/api/errors#core-feature-disabled). |
| `APP:CONFIG_INVALID` | `features` contient un nom inconnu ou une mauvaise valeur. Voir [APP:CONFIG_INVALID](/fr/api/errors#app-config-invalid). |
| `APP:CONFIG_CONFLICT` | Deux modules sont en conflit sur un build du cœur ou une `configKey`. Voir [APP:CONFIG_CONFLICT](/fr/api/errors#app-config-conflict). |
| `VITE:FEATURE_SCAN_TIMEOUT` | Le scan du build n'a fait aucun progrès pendant 30 s. Voir [VITE:FEATURE_SCAN_TIMEOUT](/fr/api/errors#vite-feature-scan-timeout). |

Voir [Temps et pause](/fr/essentials/time-and-pause) pour `simulationHold` et `hiddenHold`, et [Navigation entre scènes](/fr/essentials/scene-navigation) pour les flags de scène.
