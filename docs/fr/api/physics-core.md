---
title: "@gwenjs/physics-core"
description: Types physiques partagés, groupes de collision et lecture des événements de collision.
---

# @gwenjs/physics-core

`pnpm add @gwenjs/physics-core`

Une seule déclaration pour une option de collider, un état de capteur et un groupe de collision. `@gwenjs/physics2d` et `@gwenjs/physics3d` adaptent ce paquet.

```ts check
import { defineCollisions } from '@gwenjs/physics-core'
import type { KinematicBodyOptions } from '@gwenjs/physics-core'

const Groups = defineCollisions({
  player: ['ground', 'enemy'],
  enemy: ['ground'],
  ground: [],
})
const name: string = Groups.player.name
// A table of your game links to a group of another table, given as a value.
const Game = defineCollisions({ crate: [Groups.ground, 'crate'] })

const pose: KinematicBodyOptions<'2d'> = {
  initialPosition: { x: 0, y: 2 },
  initialRotation: 0,
}
```

`StaticBodyOptions<D>` et `DynamicBodyOptions<D>` sont déclarés ici, avec `D` égal à `'2d'` ou `'3d'`. Les options de collider 3D (`BoxColliderOptions<'3d'>`, `SphereColliderOptions<'3d'>`, `CapsuleColliderOptions<'3d'>`) portent aussi `friction` et `restitution`. Les options 2D `BoxColliderOptions<'2d'>`, `SphereColliderOptions<'2d'>` et `CapsuleColliderOptions<'2d'>` portent `sensor`, `friction`, `restitution` et `oneWay`, et n'ont ni `isSensor` ni `material`. `@gwenjs/physics2d` ré-exporte les deux types de corps sans les déclarer : écrire `StaticBodyOptions<'2d'>` et `DynamicBodyOptions<'2d'>`.

## Groupes de collision

`defineCollisions` prend une table : chaque clé est un groupe, sa liste nomme les groupes qu'il touche. L'exemple en haut de la page en construit deux.

- Une liste contient des clés de sa table, et des groupes d'autres tables, donnés comme valeurs. Un nom d'une autre table donné en texte est une erreur de type.
- Un seul côté du lien suffit, et il ne change rien dans l'autre table. Un groupe ne se touche que s'il se liste.
- Un lien n'est pas une appartenance. Une `crate` qui liste `Kit.ground` repose sur ce sol, mais le héros du kit traverse la caisse, et une requête sur `Kit.ground` ne la voit pas.
- Un collider sans groupe rencontre tous les groupes, y compris ceux dont la liste est vide.
- `linkGroups(a, b)` lie deux groupes de tables qui ne sont pas les vôtres, pour qu'ils se touchent. `@gwenjs/physics2d` et `@gwenjs/physics3d` l'exportent. Appelez-la avant de créer les corps : un collider créé avant garde ce qu'il avait, jusqu'à `setGroup` avec le même groupe. Un second appel n'ajoute rien, `linkGroups(a, a)` fait qu'un groupe se touche lui-même, et une valeur qui n'est pas un groupe lève `PHYSICS:INVALID_COLLISION_GROUPS`.
- En dev, avec le module de `@gwenjs/physics2d` ou `@gwenjs/physics3d`, un appel à `linkGroups` que vous supprimez emporte son lien, sans rechargement de la page. Un lien listé par une table, ou créé par un autre fichier, reste. Une build de production n'embarque rien de tout cela. Quatre limites :
  - Un seul côté du lien suffit et un collider garde son filtre : un corps créé ensuite rencontre encore un collider créé quand le lien existait, jusqu'à `setGroup` avec le même groupe sur ce collider, ou jusqu'à ce que le collider soit recréé.
  - Le lien appartient au fichier qui écrit `linkGroups`. Un fichier qui ne s'exécute plus (supprimé, ou dont l'import est retiré) garde ses liens jusqu'au rechargement de la page.
  - Un appel placé dans une fonction est perdu quand son fichier est rechargé, jusqu'à ce que la fonction s'exécute à nouveau.
  - Un appel écrit dans un fichier `.vue` ou `.svelte` garde son lien jusqu'au rechargement de la page : seuls les fichiers JavaScript et TypeScript sont suivis.
- Un nom qui n'est pas une clé est une erreur de type. À l'exécution, il lève `PHYSICS:INVALID_COLLISION_GROUPS`, comme plus de 32 groupes dans une table.

Un monde accueille 32 groupes, de n'importe quelles tables :

- Un groupe prend sa place à son premier usage dans le monde, par un collider ou une requête. Un collider en donne aussi une aux groupes que son groupe liste.
- Le 33e groupe lève `PHYSICS:INVALID_COLLISION_GROUPS`, qui nomme les 32 autres. Un appel refusé, quelle qu'en soit la raison, ne prend aucune place, sauf un mesh dont le chargement (téléchargement ou construction dans le worker) échoue plus tard. Chaque monde compte à part.
- En build de dev, un module réexécuté par un rechargement à chaud garde les places de ses groupes : un groupe est reconnu par son fichier, le rang de l'appel dans le fichier et son nom. Une build de production reconnaît l'objet. Un runtime sans `Error.captureStackTrace` ne garde pas les groupes.
- Un `useRaycast`, `useShapeCast` ou `useOverlap` dont la mise en place a réussi garde ses places, même si une frame plus tard est refusée.

`getColliderGroup(engine, entityId, colliderId)` rend le groupe que ce collider de `entityId` a maintenant dans `engine`, ou `undefined` sans groupe. Une dimension qui construit son propre contact y lit `otherGroup` : `onMeet` des personnages 2D et 3D le fait. `createMeets(ownership, size, contactOf)` sert aussi à une dimension : il retient qui un personnage a déjà vu signalé, et appelle ses callbacks. Un jeu appelle `onMeet`.

## Entité périmée

`PhysicsStaleEntityError` est l'unique classe qu'un appel physique lève quand son entité n'est plus vivante. Elle porte `code`, `entityId` et `operation`, et son message est `<operation> rejected a stale entity.` La dimension donne le code. Physics2D la lève avec le code `PHYSICS2D:STALE_ENTITY`, Physics3D avec `PHYSICS3D:STALE_ENTITY`. Lisez `code` pour connaître la dimension.

`guardOwner(ownership, engine, id, operation, ErrorClass)` renvoie le slot du corps que possède `id`, renvoie `undefined` pour une entité vivante sans corps, et lève `new ErrorClass(id, operation)` quand l'entité est morte. Le slot 0 est valide : comparez le résultat à `undefined`. `isStaleEntity(engine, id)` vaut false quand `engine` est `null`. `ownsBody` et `ownerOf` lisent l'enregistrement des propriétaires (`BodyOwnership`).

## Événements

`readCollisionEvents` remplit un pool fourni par l'appelant. Il écrit tous les champs d'une entrée à chaque lecture et n'en supprime aucun : un champ absent vaut `undefined`. Testez `event.sensor !== undefined`, pas `"sensor" in event`.

Dans chaque disposition, le bit 3 (valeur 8) de `flags` indique une paire avec capteur, au début comme à la fin : l'événement porte alors `sensor: true` ; sinon `sensor` vaut `undefined`.

Le pas de 16 octets : drapeaux `u32` à +8, identifiants `u16` à +12 et +14. `0xffff` signifie absent.

Le pas de 44 octets est la disposition 2D en vigueur : identifiants `u32` à +8 et +12, drapeaux `u8` à +16, puis la normale en deux `f32` à +20 et +24, le côté `u8` à +17, le point en deux `f32` à +28 et la vitesse en deux `f32` à +36. `0xffffffff` signifie absent. Le champ `normal` de l'événement vaut `{ x, y, z }` avec `z` à 0, dans le repère du monde, de A vers B. Il est entièrement nul pour une paire avec capteur et pour un contact terminé. Le lecteur crée l'objet une fois par entrée du pool et le réécrit à la lecture suivante. Le pas de 28 octets est le début du même enregistrement, sans côté, point ni vitesse, et reste lisible.

Avec le pas de 44 ou 60 octets, l'événement porte aussi `hit`, un `PackedHit` vu depuis A : `side`, le côté de A où se trouve B, `otherSide`, le côté de B où se trouve A, la normale de A vers B (aussi pour une paire avec capteur, lue sur les boîtes), le point en unités du monde et la vitesse de B moins celle de A en ce point, en unités du monde par seconde. En 2D, les codes des côtés sont 1 haut, 2 bas, 3 gauche et 4 droite. En 2D, le haut est +Y avec un `gravity.y` négatif, sinon -Y. Le côté d'une paire avec capteur est lu sur les boîtes du pas qui la commence : quand une boîte contient l'autre sur chaque axe, il dépend de la frame. En 2D, avec des centres alignés sur les deux axes, il suit la plus grande vitesse, verticale à égalité. `normalZ`, `pointZ` et `velocityZ` valent 0 en 2D. Tout `hit` est nul pour un contact terminé. Le lecteur le crée aussi une seule fois par entrée du pool. Une disposition sans lui donne `hit: undefined`.

Le pas de 20 octets est le même enregistrement sans la normale. Une disposition sans normale donne `normal: undefined`.

Le pas de 60 octets avec `flagsAt: 8` est la disposition 3D en vigueur : drapeaux `u32` à +8, identifiants `u32` à +12 et +16, la normale en trois `f32` à +20, le point en trois `f32` à +32, la vitesse en trois `f32` à +44, puis `side` et `otherSide` en `u8` à +56 et +57. `0xffffffff` signifie absent. Le champ `normal` de l'événement suit les mêmes règles qu'en 2D, et l'événement porte aussi `hit`.

En 3D, `hit.side` est dans le repère du corps de A et `hit.otherSide` dans celui de B : deux corps tournés différemment ne lisent donc pas forcément des côtés opposés. Les codes sont 1 haut (+Y), 2 bas, 3 gauche (+X), 4 droite, 5 avant (+Z) et 6 arrière. La gravité n'échange pas le haut et le bas. La normale, le point et la vitesse sont dans le repère du monde. Une paire avec capteur est lue sur les boîtes des deux formes dans le repère de chaque corps, et sur la surface touchée quand l'une est un maillage ou un champ de hauteurs. Avec des centres alignés, le côté va contre la plus grande vitesse, Y puis Z puis X à égalité ; au repos, A lit le haut et B le bas. Dans le mode local de l'adaptateur 3D, sans WASM, `normal` et `hit` sont entièrement nuls.

Le pas de 32 octets avec `flagsAt: 8` est le début du même enregistrement, jusqu'à la normale : il reste lisible, et donne `hit: undefined`.

Le pas de 20 octets avec `flagsAt: 8` est l'enregistrement 3D sans la normale.

Un compte de 0 n'écrit rien. Un compte au-delà du pool s'arrête au pool.

## Callbacks

`onContact((other, contact) => {})` est pour la fabrique d'un acteur. Hors d'un acteur, `onContact` lève `CORE:OUTSIDE_ACTOR_CONTEXT` : un système ou une scène utilise `onAnyContact`. Il est appelé une fois pour chaque paire de colliders solides de l'acteur qui commence, avec l'autre entité. `contact` est vu de l'acteur : `self` est son collider, et la normale pointe vers lui. Un acteur relâché n'entend rien avant sa prochaine vie. Une paire avec un capteur ne l'appelle jamais : utiliser `onEnter` et `onExit` sur le handle de collider d'un acteur. Pour un capteur créé par le service, utiliser le hook `physics:sensor:changed`.

### Chaque début de contact, et les fins d'un acteur

`physics2d` et `physics3d` exportent `onAnyContact((a, b, contact) => {})`, pour un système ou une scène, et `onContactEnd((other) => {})`, pour la fabrique d'un acteur. Les deux sont des auto-imports.

`onAnyContact` est appelé une fois pour chaque paire de colliders qui commence, pour toutes les entités du moteur. Il renvoie une fonction qui retire le callback. La fin du système, de la scène ou de l'acteur abonné le retire aussi. Comme `onContact`, il n'est pas mis en silence quand son propriétaire est en pause. Un callback retiré pendant un contact n'est plus appelé. Un callback ajouté pendant un contact entend à partir du suivant.

`onContactEnd` est appelé une fois pour chaque paire de colliders solides de l'acteur qui se termine : deux paires avec un même `other` donnent deux appels. `other` peut être mort. La fin arrive aussi après `remove()` ou `enabled = false` sur un collider de l'acteur, et pour un corps créé par le service. Le callback vit d'une vie de pool à la suivante : un acteur relâché ou détruit n'entend rien. Hors de la fabrique d'un acteur, il lève `CORE:OUTSIDE_ACTOR_CONTEXT`.

Créé dans le `enter` d'un état de `useStates()`, un `onContact` ou un `onContactEnd` finit avec l'état. Un contact qui commence dans un état et finit dans le suivant n'appelle pas le `onContactEnd` du premier : pour l'entendre, abonnez-vous dans la fabrique.

Une paire avec un capteur n'appelle ni l'un ni l'autre. Un chunk de tilemap n'a pas d'entité : un contact avec lui n'appelle rien non plus. Ordre : `physics:collision`, puis `onContact` et `onAnyContact` d'une paire, puis ceux de la paire suivante, puis `onEnter` / `onExit`. Une paire qui se termine appelle `onContactEnd` à son tour. Un callback qui lève isole le plugin physique, comme avec `onContact`.

`contact` est **un seul objet, réutilisé à chaque contact**. Lisez-le pendant l'appel, et copiez ce que vous gardez. En build dev, une lecture plus tard lève `PHYSICS:CONTACT_EXPIRED`. Une build de production n'a aucune vérification. Seul `otherGroup` est cherché à chaque lecture : après un `setGroup` dans un callback précédent il donne le nouveau groupe, après un retrait `undefined`.

| Champ | Type | Sens |
| --- | --- | --- |
| `self` | `number \| undefined` | Id du collider de `a` |
| `otherCollider` | `number \| undefined` | Id du collider de `b` |
| `otherGroup` | `PhysicsGroup \| undefined` | Groupe qu'a `otherCollider` maintenant, `undefined` sans groupe |
| `normalX`, `normalY` | `number` | Normale unitaire, vers `a` |
| `normalZ` | `number` | 3D seulement |

Le type est `Contact2D` en `physics2d`, et `Contact3D`, qui l'étend, en `physics3d`. En 2D, `y` descend : une boîte posée sur un sol reçoit `normalY` négatif. En 3D elle reçoit `normalY` positif.

## Module

`definePhysicsModule` construit un module à partir d'une `PhysicsModuleDefinition`. Son `setup` enregistre la déclaration du plugin avec les options résolues, copie les auto-imports dans l'ordre donné, et ajoute le plugin Vite construit depuis ces options. `coreBuild` est obligatoire et copié dans `meta.coreBuild` : physics2d passe `{ id: "physics2d" }`, physics3d `{ id: "physics3d" }`. Le helper n'ajoute aucune valeur par défaut et ne vérifie rien ; `defineGwenModule` rejette un id vide. `defaults` et `validate` restent les objets passés par l'appelant. Un nom vide est rejeté avec le code `KIT:MODULE_INVALID`.

## Plugin

`createPhysicsPlugin` construit un plugin à partir d'un `PhysicsAdapter`. `setup` range `api` sous la clé de service et route `entity:destroy`, `engine:before-update` et `engine:update` vers cet adaptateur. `beginFrame`, quand l'adaptateur en a un, tourne à chaque `engine:before-update`. `step` ne tourne que lorsque `dt > 0`. À chaque `engine:update`, le plugin lit `eventView`. Sans vue, ou avec un compte de 0, il n'émet rien. Sinon les transitions de capteur passent d'abord, chacune appelant le hook `physics:sensor:changed`. À la première transition d'une frame, le plugin demande, avec `callHookWith`, si ce hook a un listener, et s'il en a un l'appelle avec `callHook` : un espion `beforeEach` ou `afterEach` voit cette transition deux fois. Sans listener, les transitions suivantes de la frame n'appellent rien. Quand la liste de contacts résolus est vide, le plugin n'appelle ni `physics:collision`, ni `onContacts`, ni `onContactsLazy`, ni un callback de contact. Les transitions de capteur de cette frame partent quand même. Quand la liste n'est pas vide, l'ordre continue avec le hook `physics:collision`, `onContacts`, `onContactsLazy`, puis les callbacks de contact paire par paire, puis `onEnter` / `onExit`. La liste des contacts n'est construite que pour un consommateur, au plus une fois par frame : un listener de `physics:collision`, un adaptateur avec `onContacts`, ou un appel de la fonction reçue par `onContactsLazy`. Tous partagent les mêmes objets, et une liste gardée ne change jamais. Le plugin demande avec `callHookWith` si le hook a un listener, puis fait tourner les listeners avec `callHook`. Un espion `beforeEach` ou `afterEach` voit la question, avec une liste vide et gelée. S'il y a un listener, il voit ensuite l'appel lui-même, avec les contacts : deux appels par frame. Un adaptateur qui ne veut les contacts qu'à la demande déclare `onContactsLazy` à la place de `onContacts` ; il abandonne la fonction à son prochain `eventView`. L'adaptateur 3D le fait : `getCollisionContacts` construit la liste à son premier appel. Une entrée part quand `isActive` passe de faux à vrai. Une sortie part quand il passe de vrai à faux. Le moteur garde un compte par entité et id de capteur. `update` et le dispatch avancent ce compte et posent `isActive` à `count > 0`. Une fin sans compte gardé ne range rien. Le compte ne descend pas sous 0. Un id que `resolveSensorId` refuse ne change pas ce capteur. Détruire une entité oublie les comptes de capteur de cette entité. Aucune sortie et aucun `physics:sensor:changed` ne part pour elle. Un handler `physics:collision` rejeté est publié sur le bus d'erreurs du moteur, code `CORE:PLUGIN_RUNTIME_ERROR`, source le nom du plugin. `makeAdapter` reçoit le `PhysicsSensorTracker` du moteur. `setup` le fait repartir sans aucun compte : un plugin réutilisé lit 0. L'entrée `@gwenjs/physics-core/testing` n'existe pas : on lit un compte avec le `getSensorState` du service, ou par le tracker donné à `makeAdapter`. `set` range `contactCount` et `isActive` tels quels, y compris `isActive: true` avec `contactCount: 0` et `isActive: false` avec un compte au-dessus de 0. `read` renvoie cette paire. `update` avance le même compte que le dispatch et n'émet rien. `set` n'émet rien. `teardown` vide les callbacks de contact de ce moteur, puis appelle `dispose`. Un second `teardown` ne vide pas les callbacks inscrits après le premier, et n'appelle pas `dispose` une seconde fois. Une exception de la fabrique d'adaptateur est l'erreur rejetée par `engine.use`.

## Migration

Noms livrés avec la couche physique partagée. L'ordre des hooks, la règle du contact vide, et `set` restent dans [Plugin](#plugin) et [Callbacks](#callbacks).

| Nature | Ancien | Nouveau |
| --- | --- | --- |
| export | `RigidBodyType`, `BODY_TYPE` (2D), `Physics3DBodyKind` (3D) | `BodyKind`, `BODY_KIND_CODE` (`@gwenjs/physics-core`) |
| export | `PhysicsQualityPreset`, `Physics3DQualityPreset`, `QUALITY_PRESETS` | `QualityPreset`, `QUALITY_PRESET_CODE` (`@gwenjs/physics-core`) |
| export | `Physics3DVec3`, `Physics3DQuat`, `Physics3DEntityId` | `Vec3`, `Quat` (`@gwenjs/math`), `EntityId` (`@gwenjs/schema`) |
| export | `Physics3DCollisionContact`, `Physics3DSensorState` (3D). Les déclarations 2D utilisaient ces noms de contact et de capteur. | `CollisionContact`, `SensorState` (`@gwenjs/physics-core`) |
| export | `ContactEvent` (2D), `ContactEvent3D` | retiré. La charge utile est `CollisionContact` (`@gwenjs/physics-core`) |
| export | `Physics2DStaleEntityError` (2D) | `PhysicsStaleEntityError` (`@gwenjs/physics-core`). Le code est PHYSICS2D:STALE_ENTITY |
| export | `Physics3DStaleEntityError` (3D) | `PhysicsStaleEntityError` (`@gwenjs/physics-core`). Le code est PHYSICS3D:STALE_ENTITY |
| export | `StaticBodyHandle3D`, `DynamicBodyHandle3D`, `KinematicBodyHandle3D`, `BoxColliderHandle3D`, `SphereColliderHandle3D`, `CapsuleColliderHandle3D` (3D) | `StaticBodyHandle`, `DynamicBodyHandle`, `KinematicBodyHandle`, `BoxColliderHandle`, `SphereColliderHandle`, `CapsuleColliderHandle` (`@gwenjs/physics3d`). Les autres handles 3D gardent leur suffixe 3D |
| export | `CircleColliderHandle` (2D) | `SphereColliderHandle` (`@gwenjs/physics2d`) |
| option | `membershipLayers` / `filterLayers` (collider 2D), `layers` (collider 3D, collider composé, boîtes statiques en masse et bitmask brut des requêtes spatiales) | `group`, un groupe de `defineCollisions`, sur un collider ; `groups`, un groupe ou une liste de groupes, sur une requête spatiale |
| option | `materialPreset` (3D) | `material`, une chaîne |
| option | `initialAngle` (cinématique 2D) | `initialRotation` |
| option | champ de prefab `initialVelocity` avec les composantes vx et vy (2D) | `initialLinearVelocity` |
| option | une gravité numérique plus `gravityX` (2D) | `gravity` sous forme de `Vec2` partiel |
| option | config 3D `layers` typé comme une liste de chaînes | retiré. Déclarez les groupes avec `defineCollisions` |
| option | `BoxColliderOptions.d` (2D) | retiré |
| hook | `physics3d:collision`, `physics3d:sensor:changed` | `physics:collision`, `physics:sensor:changed` |
| hook | `physics3d:step`, `physics3d:collisionStart`, `physics3d:collisionEnd` (jamais émis) | retiré |
| key | extension de prefab `physics` (2D) | `physics2d` |
| signature | `addBoxCollider` / `addBallCollider` prenant d'abord un handle de corps (2D) | le premier argument est `entityId` |
| signature | `createPhysicsKinematicSyncSystem` comme un objet simple | une valeur `definePlugin`. Il exige le service `physics2d` ou `physics3d`, sinon `engine.use` rejette `CORE:PLUGIN_DEPENDENCY_MISSING` |

### Changements de comportement

| Sujet | Changement |
| --- | --- |
| Pas 2D | Pas de pas quand `dt` est NaN, ou vaut 0 ou est négatif. Un delta au-dessus de 1 s, `Infinity` compris, lève `PHYSICS2D:INVALID_STEP_DELTA`. |
| Force 3D | `applyForce` range la force et l'applique une fois par frame, force fois `dt`. |
| Force 2D | Une force est perdue quand `dt` n'est pas fini ou n'est pas au-dessus de zéro : `applyImpulse` n'est pas appelé avec une impulsion nulle, et la somme est vidée. |
| `applyForce` 2D | Sur un corps désactivé, `applyForce` ne fait rien, comme en 3D. Une force ajoutée pendant la désactivation n'atteint plus le corps après `enable()`. |
| Force restante 2D | Une force restante, pas encore envoyée par une frame, est perdue à `disable()` et quand le pool libère l'acteur. Elle n'est pas appliquée après `enable()`. |
| Filtres 3D | Le `group` d'un collider prend effet. |
| Matériau 3D | Un nom de matériau inconnu lève `PHYSICS3D:UNKNOWN_MATERIAL`. |
| Contacts 2D | Une frame sans contact possédé n'émet pas `physics:collision`. Voir [Plugin](#plugin). |
| Ordre 3D | Les transitions de capteur passent avant `physics:collision` et `onContact`. Les transitions de capteur passent aussi sur une frame sans contact possédé. Voir [Plugin](#plugin). |
| Entités de `onContact` | `contact.entityA` / `contact.entityB` -> `other` : `onContact((other, contact) => {})`. |
| Filtre de `onContact` | Le second argument `entityId` -> `onAnyContact((a, b, contact) => {})`, pour un système ou une scène : `onContact` lève maintenant hors d'un acteur. |
| Fin de contact | `started: false` -> `onContactEnd((other) => {})`. |
| Capteur et contact | `onContact` sur un capteur -> `onEnter` / `onExit`. |
| Relecture 3D | `getCollisionContacts` est vide dans les handlers de collision et de capteur. |
| Liste des contacts | Construite seulement pour un consommateur. Un espion de `physics:collision` voit une liste vide, puis, quand le hook a un listener, les contacts. Voir [Plugin](#plugin). |
| Hook de capteur | Sans aucun écouteur, un seul appel `physics:sensor:changed` par frame. Avec un listener, un espion voit la première transition d'une frame deux fois. Voir [Plugin](#plugin). |
| Champs d'événement | `readCollisionEvents` écrit `undefined` au lieu de supprimer un champ. Les ids de collider de `CollisionEvent` 2D sont typés `number \| undefined`. `"sensor" in event` est maintenant toujours vrai : tester `event.sensor !== undefined`. |
| Corps désactivé 2D | `physics2d:body-disabled` ne part que si le plugin a un moteur courant, comme en 3D. Sans moteur, les corps désactivés de ce pas sont vidés puis perdus : aucun appel de hook, aucun signalement sur le bus d'erreurs. |
| Teardown | `teardown()` hors d'un moteur ne lève pas. |
| Tracker | `PhysicsSensorTracker` gagne `set`. Voir [Plugin](#plugin). |
| Appels de capteur | `onSensorEnter` et `onSensorExit` sont retirés. Utiliser `handle.onEnter` et `handle.onExit` sur le handle de collider d'un acteur. Pour un capteur créé par le service, utiliser le hook `physics:sensor:changed`. Voir [Callbacks](#callbacks). |
| Liste de capteurs | `createSensorRegistry` et le type `SensorRegistry` sont retirés. Les remplacements sont ceux de la ligne ci-dessus. |
| Vite | Les fabriques de plugin Vite s'importent depuis l'entrée `module` du paquet. |
| Plafond | Le `maxLinearVelocity` par défaut est de 400 mètres par seconde. |
