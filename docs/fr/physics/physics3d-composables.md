---
title: Composables Physics 3D
description: API centré sur les composables pour la physique de corps rigides 3D dans GWEN avec Rapier3D.
---

# Composables Physics 3D

**Package:** `@gwenjs/physics3d`

Les composables Physics 3D ajoutent la dynamique des corps rigides et les collisions aux acteurs dans l'espace tridimensionnel. Comme pour la 2D, ils sont appelés à l'intérieur de `defineActor()` et fonctionnent avec le graphe de scène. La physique 3D inclut des fonctionnalités avancées comme les raycasts, les shape casts et les colliders de mesh pour les environnements complexes.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useCapsuleCollider, useDynamicBody } from "@gwenjs/physics3d";
import type { CapsuleColliderHandle, DynamicBodyHandle } from "@gwenjs/physics3d";

const Position = defineComponent({
  name: "DocsPhysics3dComposablePos",
  schema: { x: Types.f32, y: Types.f32, z: Types.f32 },
  defaults: { x: 0, y: 0, z: 0 },
});

const HeroPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0, z: 0 } }]);

export const HeroActor = defineActor(HeroPrefab, () => {
  const body: DynamicBodyHandle = useDynamicBody({ mass: 1, fixedRotation: true });
  const capsule: CapsuleColliderHandle = useCapsuleCollider({ radius: 0.4, height: 1.2 });
  void body;
  void capsule;
});
```

## Les bases

Déclarez la physique 3D à l'intérieur de `defineActor()` — une fois par type d'acteur :

```ts
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'
import { onContact, useDynamicBody, useSphereCollider } from '@gwenjs/physics3d'

const BallPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0, z: 0 } }])

export const BallActor = defineActor(BallPrefab, () => {
  const body = useDynamicBody({ mass: 2, ccdEnabled: true })
  useSphereCollider({ radius: 0.5 })

  onContact((other) => {
    console.log('Contact', other)
  })

  onUpdate(() => {
    // Update ball logic each frame
  })
})
```

Le plugin fait automatiquement :
- Enregistre le corps avec la simulation physique 3D
- Synchronise les formes de collider et les transformations
- Envoie les événements de collision
- Nettoie quand l'acteur disparaît

`maxLinearVelocity` (défaut `400` m/s) règle le plafond de GWEN et le plafond Rapier après chaque sous-pas. Un corps dynamique plus rapide est ramené à ce plafond et reste actif. Après un pas qui désactive un corps, le plugin émet `physics3d:body-disabled` avec `{ entity, reason }`. Cela comprend un corps dynamique hors du monde et un corps mis en quarantaine par Rapier (`record_rapier_quarantine` dans `crates/gwen-core/src/physics3d/world.rs`). `reason` vaut `non-finite`, `out-of-bounds` ou `velocity`. Un delta de pas au-dessus de 1 s est refusé avec `PHYSICS3D:INVALID_STEP_DELTA`. Une coordonnée de requête hors de ±1e7 est refusée avec `PHYSICS3D:INVALID_QUERY`.

## Comportement Rapier 0.36

Rapier limite la vitesse linéaire après chaque sous-pas du solveur. Le plafond par défaut est 400 m/s. `maxLinearVelocity` règle le plafond de GWEN et ce plafond Rapier (`set_max_linear_velocity` dans `crates/gwen-core/src/physics2d/world.rs` et `crates/gwen-core/src/physics3d/world.rs`). Un nouveau monde 2D part de 400 fois son unité de longueur (20000 au défaut de 50), un nouveau monde 3D de 400 (`DEFAULT_MAX_LINEAR_VELOCITY` dans `crates/gwen-core/src/physics2d/world.rs` et `crates/gwen-core/src/physics3d/world.rs`). Une valeur non finie, nulle ou négative est refusée et les deux plafonds restent.

Un corps s'endort après une demi-seconde sous le seuil de sommeil (`default_time_until_sleep` dans `rapier3d-0.36.1/src/dynamics/rigid_body_components.rs`, le test `a_resting_box_sleeps_after_half_a_second` dans `crates/gwen-core/tests/physics3d_rapier_036.rs`). Une île s'endort une fois que chaque corps qui la compose est éligible (le test `an_island_sleeps_only_when_every_body_is_eligible` dans `crates/gwen-core/tests/physics3d_rapier_036.rs`).

Avec un sous-pas de CCD, une boîte dynamique rapide ne traverse pas un mur fixe mince, même si son propre drapeau CCD est éteint (le test `low_preset_does_not_tunnel_a_fast_box` dans `crates/gwen-core/tests/physics2d_rapier_036.rs`). Le préréglage Low garde ce sous-pas (`solver_config` dans `crates/gwen-core/src/physics_common/quality.rs`). Zéro sous-pas coupe cette CCD, et la même boîte traverse le mur (le test `ccd_off_with_zero_substeps_tunnels` dans `crates/gwen-core/src/physics2d/world.rs`).

Des itérations de solveur en plus ajoutent des sous-pas pour toute l'île qui contient le corps. En 2D, `additionalSolverIterations` est stocké à 16 au plus (`additionalSolverIterations` dans `packages/physics2d/src/types/api.ts`, `MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` dans `crates/gwen-core/src/physics2d/world.rs`). En 3D, `set_body_solver_iterations` utilise le même plafond 0–16 (`MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` et `set_body_solver_iterations` dans `crates/gwen-core/src/physics3d/world.rs`). 0 n'ajoute aucun sous-pas. 17 et au-dessus sont stockés comme 16. Le plugin physics3d invoque `physics3d_set_body_solver_iterations` seulement quand le nombre choisi est supérieur à 0 (`QUALITY_ITER_MAP` dans `packages/physics3d/src/plugin/body-management.ts`).

## Corps

Chaque acteur a besoin d'exactement un composable de corps :

| Composable | Cas d'usage |
|---|---|
| `useDynamicBody(opts?)` | Entièrement simulé : gravité, forces, collisions. Personnages, véhicules, objets interactifs. |
| `useKinematicBody(opts?)` | Piloté manuellement : se déplace sur commande, ne répond pas aux forces. Ascenseurs, portes coulissantes, plateformes mobiles. |
| `useStaticBody()` | Ne bouge jamais : terrain, murs, structures immobiles. |

Un second composable de corps lève `PHYSICS3D:BODY_ALREADY_EXISTS`. Le corps est construit à la fin de la factory, ou à son premier usage. Une réutilisation de pool garde le même corps 3D : joints, contrôleur de personnage et formes ajoutées par le service restent. La 2D en construit un nouveau : ce que le service avait ajouté disparaît.

`mass` est la masse totale d'un corps dynamique, 1 kg sans valeur, quelles que soient ses formes : la `density` d'une forme n'a aucun effet sur lui. Avant, chaque forme ajoutait sa densité x volume : pour garder ce poids, donnez `mass` = ancienne masse (1 sans valeur) + densité x volume de chaque forme. Un corps créé par `physics.createBody` les ajoute toujours.

Un capteur d'un acteur ne change rien au mouvement de son corps : ni poids, ni centre, ni rotation. Seuls, les capteurs comptent : un corps sans autre forme garde leur poids. Un capteur du service fait de même. Pour lui donner un poids sur un corps de `physics.createBody`, donnez `density` à un capteur boîte, sphère, capsule, convexe ou compound, un nombre en kg/m³. Pour une zone d'acteur avec `density`, voir [Donner un poids à une zone](#zone-weight).

Un corps démarre à la pose du nœud 3D de l'acteur, ou à son `initialPosition` et son `initialRotation` quand vous les donnez. Un `acquire` du pool le remet à la pose du nœud, et un corps `dynamic` ou `kinematic` réutilisé démarre à l'arrêt.

Après chaque pas, un corps `dynamic` et un corps `kinematic` écrivent la position et la rotation du nœud 3D de l'acteur : l'acteur est dessiné là où est son corps. Sous un parent, le nœud reçoit la pose locale qui l'y place ; un parent d'échelle 0 sur un axe laisse le nœud tel quel. Un corps statique n'écrit rien. Pour déplacer un acteur, déplacez son corps : un nœud écrit à la main sous un corps `kinematic` est écrasé au pas suivant, ce qui n'était pas le cas avant. `disable()` puis `enable()` remet un corps `dynamic` à la pose du nœud, et non à son `initialPosition` ; un corps statique et un corps `kinematic` gardent leur pose de départ.

`moveTo` d'un corps cinématique prend des unités monde, sous un parent aussi.

```ts
// Caisse en chute 3D
const CrateActor = defineActor(CratePrefab, () => {
  useDynamicBody({ mass: 10, linearDamping: 0.2 })
  useBoxCollider({ w: 1, h: 1, d: 1 })
})

// Ascenseur se déplaçant sur une piste
const ElevatorActor = defineActor(ElevatorPrefab, () => {
  const body = useKinematicBody()
  useBoxCollider({ w: 4, h: 0.5, d: 4 })

  let elapsed = 0
  onUpdate((dt) => {
    elapsed += dt
    const y = Math.sin(elapsed) * 5
    body.moveTo(0, y, 0)
  })
})

// Terrain (peut utiliser des colliders de mesh pour l'efficacité)
const TerrainActor = defineActor(TerrainPrefab, () => {
  useStaticBody()
  useMeshCollider({ vertices: terrainVerts, indices: terrainIndices })
})
```

## Colliders

Une boîte, une sphère, une capsule, un mesh, un convex et un compound vont sur l'unique corps de l'acteur, dans n'importe quel ordre avec le composable de corps, plusieurs formes sur un seul corps. Seule, une forme crée un corps statique au nœud de l'acteur. Un heightfield fait de même. Un compound est la forme courte de plusieurs appels de formes, dans l'ordre de sa liste ; une liste vide n'ajoute rien. Le `colliderId` d'une forme est son index dans l'acteur.

`useMeshCollider` prend `sensor` (`isSensor` avant) et pas de `oneWay`. Le mesh est construit après la factory : `status` y vaut `'loading'`. `ready` se règle une seule fois : elle se résout quand le mesh entre dans le monde pour la première fois, après la construction du corps pour un petit mesh, après le chargement pour un fichier pré-calculé ou un mesh de 500 triangles ou plus. Elle rejette quand le mesh, ou un matériau posé pendant le chargement, est refusé, quand le chargement échoue, quand l'acteur finit avant, ou quand le moteur finit pendant un chargement. Elle reste en attente après `remove()` ou `abort()`, et quand le moteur finit alors que le corps est désactivé.

Ajoutez des formes de collision avec des composables collider. Un acteur peut avoir plusieurs colliders :

| Composable | Forme | Meilleur pour |
|---|---|---|
| `useBoxCollider(opts)` | Boîte alignée sur les axes | Caisses, bâtiments, structures simples |
| `useSphereCollider(opts)` | Sphère | Balles, explosions, objets ronds |
| `useCapsuleCollider(opts)` | Capsule (cylindre arrondi) | Personnages, mouvement lisse |
| `useConvexCollider(opts)` | Enveloppe convexe des sommets | Formes irrégulières (rochers, astéroïdes) |
| `useCompoundCollider(opts)` | Plusieurs formes combinées | Objets complexes (robots, véhicules) |
| `useMeshCollider(opts)` | Mesh triangulaire (concave) | Terrain, environnement (corps statiques uniquement) |
| `useHeightfieldCollider(opts)` | Grille d'hauteur | Terrain à partir de heightmaps |

```ts
// Personnage avec capsule
const CharacterActor = defineActor(CharacterPrefab, () => {
  useDynamicBody({ mass: 1 })
  useCapsuleCollider({ radius: 0.4, height: 1.8 })
})

// Astéroïde avec enveloppe convexe
const AsteroidActor = defineActor(AsteroidPrefab, () => {
  useDynamicBody({ mass: 5 })
  useConvexCollider({
    vertices: asteroidVertices,
  })
})

// Robot avec collider composé (tête + corps + jambes)
const RobotActor = defineActor(RobotPrefab, () => {
  useDynamicBody({ mass: 50 })
  useCompoundCollider({
    shapes: [
      { type: "box", halfX: 0.5, halfY: 1, halfZ: 0.5, offsetY: 0.5 },
      { type: "sphere", radius: 0.5, offsetY: 2 },
      { type: "capsule", radius: 0.2, halfHeight: 0.5, offsetY: -0.5 },
    ]
  })
})

// Terrain avec collider de mesh (BVH pré-calculé au build : demande vite.bvhPrebake: true)
const TerrainActor = defineActor(TerrainPrefab, () => {
  useStaticBody()
  const mesh = useMeshCollider('./terrain.glb')
  mesh.ready.then(
    () => console.log('Terrain collider loaded'),
    (err) => console.error(err), // Un chargement raté rejette avec PHYSICS3D:BVH_LOAD_FAILED et met mesh.status à 'error'
  )
})
```

### Options des colliders

Aucun collider ne prend d'échelle, ni celle de l'acteur, ni celle de son parent, même un collider de mesh. Le mesh dessiné (l'image) la prend. Multipliez les tailles. La place, elle, suit le parent.

**`BoxColliderOptions<"3d">`, `SphereColliderOptions<"3d">` et `CapsuleColliderOptions<"3d">` acceptent :**
- `offsetX?: number`, `offsetY?: number`, `offsetZ?: number` — Décalage de position locale
- `sensor?: boolean` — Événements seuls, ne retient rien (`isSensor` avant)
- `oneWay?: boolean` — Une plateforme à sens unique ne retient les corps que par le dessus, le côté opposé à la gravité. Si la plateforme est tournée, ce côté tourne avec elle. L'angle de l'autre corps ne compte pas.
- `group?: PhysicsGroup` — Un groupe de `defineCollisions`, voir [Groupes de collision](#groupes-de-collision).
- `material?: string` — Nom de preset : `default`, `ice`, `rubber` ou `metal`. Un nom inconnu lève `PHYSICS3D:UNKNOWN_MATERIAL`. Résolu sur le backend WASM seulement.
- `friction?: number` — Frottement de surface, 0 ou plus. Un nombre explicite remplace le frottement du preset.
- `restitution?: number` — Rebond, `0` pour aucun, par exemple `0.7`. Un nombre explicite remplace la restitution du preset.

Un `friction` ou `restitution` explicite remplace ce seul champ du preset `material`, `0` compris. L'autre champ garde la valeur du preset. `{ material: 'rubber', friction: 0 }` glisse comme la glace et rebondit encore comme le caoutchouc. La `density` d'un preset ne leur est pas appliquée : voir [Donner un poids à une zone](#zone-weight).

`useConvexCollider` et chaque forme de `useCompoundCollider` prennent `sensor` (`isSensor` avant).

**Convexe** accepte `sensor`, `group`, `material`, `friction` et `restitution` avec le même sens. Il n'a ni décalage de position ni `oneWay`. Les sommets sont copiés à l'appel.

**Heightfield** accepte `group`, `material`, `friction` et `restitution` avec le même sens. Il n'a ni `sensor`, ni `oneWay`, ni décalage de position. Les hauteurs sont copiées à l'appel.

`useHeightfieldCollider` renvoie un `HeightfieldColliderHandle3D` : un `BodyCollider` avec `update()`. `update(heights)` copie les hauteurs, garde `colliderId`, `enabled`, le matériau et le filtre, et ne fait rien après `remove()`. Sans corps dans le monde (dans la factory, ou désactivé) les hauteurs ne sont pas vérifiées : la construction suivante lève `PHYSICS3D:INVALID_SHAPE` ou `INVALID_COLLIDER`. Dans le monde, des hauteurs refusées lèvent les mêmes codes et le collider sort du monde jusqu'à un `update()` valide, ou une construction suivante avec les dernières hauteurs valides.

```ts
// Plusieurs formes sans composable de corps : un seul corps statique.
useHeightfieldCollider({ heights: new Float32Array(16), rows: 4, cols: 4, scaleX: 32, scaleZ: 32 })
useBoxCollider({ w: 1, h: 4, d: 32, offsetX: 16 })
```

**Mesh** accepte `offsetX`, `offsetY`, `offsetZ`, `sensor`, `group`, `material`, `friction` et `restitution` avec le même sens. Un `friction` ou `restitution` explicite remplace ce seul champ du preset `material`, `0` compris. La densité du preset n'est pas appliquée à un mesh.

**Compound** accepte `group` avec le même sens, partagés par toutes les formes. Il n'a pas de `material`. Chaque forme de `shapes` a son propre décalage, son `sensor`, sa `friction` et sa `restitution`. Un compound sans `group` touche tous les groupes.

**Collider de boîte :**
- `w: number` — Largeur (X)
- `h: number` — Hauteur (Y)
- `d?: number` — Profondeur (Z). Vaut `w` par défaut

**Sphère et capsule :**
- `radius: number` — Rayon

**Capsule :**
- `height: number` — Longueur du cylindre, sans les deux bouts ronds ; la capsule 2D prend la hauteur totale. La demi-hauteur stockée est `height / 2`.
- `axis?: 'x' | 'y' | 'z'` — Axe de la capsule. `'y'` par défaut.

**Collider convexe :**
- `vertices: Float32Array` — Positions des sommets [x, y, z, x, y, z, ...]

**Collider de mesh (concave) :**
- `vertices?: Float32Array` — Positions des sommets
- `indices?: Uint32Array` — Indices de triangles
- `__bvhUrl?: string` — URL du BVH pré-balisé, posée par le build à partir d'un chemin `.glb` (asynchrone, recommandé). Ne l'écrivez pas à la main.
- La forme chemin `useMeshCollider('./terrain.glb', options?)` prend les options du **Mesh** listées ici, sans `vertices`, `indices` ni `__bvhUrl`, plus `mesh?: string`, le nom du mesh à pré-calculer (omis : le premier mesh en triangles du fichier). Elle demande `vite.bvhPrebake: true`, un chemin littéral de chaîne (ou une liaison `const` d'un tel littéral), des options écrites comme un littéral d'objet dans l'appel et un littéral de chaîne pour `mesh`. Un appel que le build n'a pas réécrit lève une erreur : voir Colliders de mesh avec BVH plus bas.
- La forme handle `useMeshCollider(handle, options?)` prend le handle renvoyé par `preloadMeshCollider(url)` et les mêmes options sans `mesh` : voir Préchargement des colliders de mesh plus bas.
- `material?: string` — Nom de preset : `default`, `ice`, `rubber` ou `metal`. Un nom inconnu lève `PHYSICS3D:UNKNOWN_MATERIAL`.
- `friction?: number` — Frottement de surface, 0 ou plus. Un nombre explicite remplace le frottement du preset.
- `restitution?: number` — Rebond, `0` pour aucun, par exemple `0.7`. Un nombre explicite remplace la restitution du preset.

**Collider heightfield :**
- `heights: Float32Array` — Tableau plat par lignes de `rows × cols` valeurs d'hauteur
- `rows: number` — Nombre de lignes (axe Z), 2 ou plus
- `cols: number` — Nombre de colonnes (axe X), 2 ou plus
- `scaleX?: number` — Largeur du heightfield dans le monde, en mètres. Vaut `1` par défaut
- `scaleY?: number` — Multiplicateur de hauteur maximale dans le monde, en mètres. Vaut `1` par défaut
- `scaleZ?: number` — Profondeur du heightfield dans le monde, en mètres. Vaut `1` par défaut
- `group?: PhysicsGroup` — Voir [Groupes de collision](#groupes-de-collision)

### Donner un poids à une zone {#zone-weight}

Un capteur sans `density` ne pèse rien : le corps bouge comme sans la zone. Donnez une `density` au capteur et il compte :

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useDynamicBody, useSphereCollider } from "@gwenjs/physics3d";

export const Magnet = defineActor(definePrefab([]), () => {
  useDynamicBody({ mass: 4 });
  useBoxCollider({ w: 1, h: 1 });
  useSphereCollider({ radius: 3, offsetX: 1, sensor: true, density: 0.1 });
});
```

- Sur un acteur, une `density` au-dessus de 0 dit seulement que la zone compte, pour le centre et la rotation : chaque forme compte pareil par unité de volume. Le poids reste la `mass` du corps, 1 kg sans valeur, donc `0.1` et `5` donnent le même résultat. Une zone à 0 ne change rien.
- Le nombre n'est en kg/m³ que pour les colliders du service.
- Un corps qui n'a que des zones sans `density` garde leur poids.
- `useBoxCollider`, `useSphereCollider`, `useCapsuleCollider`, `useConvexCollider` et chaque forme de `useCompoundCollider` prennent `density`. `useMeshCollider` et `useHeightfieldCollider` non.
- Une zone avec une `density` NaN, infinie ou négative lève `PHYSICS3D:INVALID_COLLIDER`.
- Une `density` sans effet écrit `PHYSICS3D:DENSITY_IGNORED` en dev : sur un solide d'un acteur, sur un solide boîte, sphère, capsule ou partie de compound du service, sur un mesh ou un heightfield.

## Événements

Un corps cinématique solide ne reçoit aucun événement d'un autre corps solide cinématique ou statique ; un capteur les reçoit.

### Contacts

Dans un acteur, appelez `onContact((other, contact) => {})` au début, et `onContactEnd((other) => {})` pour les fins. `onContact` ne s'emploie que dans un acteur : ailleurs il lève `CORE:OUTSIDE_ACTOR_CONTEXT`. Un système ou une scène appelle `onAnyContact((a, b, contact) => {})`. Pour les zones, utilisez `onEnter`, `onExit` et `touching` : voir [Zones de déclenchement](#zones-de-declenchement).

`contact` porte les ids de collider `self` et `otherCollider`, et une normale unitaire. Il est réutilisé : copiez ce que vous gardez. En dev, une lecture plus tard lève `PHYSICS:CONTACT_EXPIRED`. La normale pointe vers l'acteur (dans `onAnyContact`, vers `a`) : sur un sol, `normalY` est au-dessus de 0. `contact.otherGroup` est le groupe qu'a `otherCollider` maintenant : `contact.otherGroup === Groups.enemy` dit ce qui a été touché, voir [Groupes de collision](#groupes-de-collision). Une paire avec un capteur n'appelle jamais `onContact`. Un tilemap n'a pas d'entité : `onContact` ne s'exécute pas pour lui, `touching` le compte.

Ordre : `physics:collision`, puis `onContact` et `onAnyContact` d'une paire, puis ceux de la paire suivante, puis `onEnter` / `onExit`.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onContact, useBoxCollider, useDynamicBody } from "@gwenjs/physics3d";

export const Hero = defineActor(definePrefab([]), () => {
  useDynamicBody();
  useBoxCollider({ w: 1, h: 2, d: 1 });
  onContact((other, contact) => {
    // Le héros est tombé sur `other`, un ennemi : le haut est `+y`.
    if (contact.normalY > 0.7) console.log("stomped", other);
  });
});
```

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics3d";

export const Coin = defineActor(definePrefab([]), () => {
  const coin = useBoxCollider({ w: 1, h: 1, d: 1, sensor: true });
  coin.onEnter((other) => console.log("taken by", other));
});
```

### Zones de déclenchement

Chaque poignée de collider d'un acteur dit qui le touche. Dans `onEnter(fn)`, `other` est l'entité qui est entrée. `onExit(fn)` s'exécute quand une entité ne touche plus le collider, même si elle meurt. `touching` compte les autres qui touchent le collider maintenant.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics3d";

export const Door = defineActor(definePrefab([]), () => {
  const zone = useBoxCollider({ w: 2, h: 3, d: 1, sensor: true });
  zone.onEnter((other) => console.log("open for", other));
  zone.onExit(() => {
    if (zone.touching === 0) console.log("close");
  });
});
```

## Requêtes

Interrogez le monde physique avec `usePhysics3D()`. Chaque appel répond tout de suite : appelez-le à chaque image pour un test par image. En mode simulation locale, `castRay` et `castShape` renvoient `null` et `overlapShape` renvoie `[]`.

::: tip Composables à slot
`useRaycast`, `useShapeCast` et `useOverlap` renvoient un handle que le pas physique remplit après chaque pas avec la réponse de `castRay`, `castShape` et `overlapShape`. Voir [Slots par pas](#slots-par-pas). En mode simulation locale, le handle reste vide.
:::

La direction d'un cast (`castRay`, `castShape`, `useRaycast`, `useShapeCast`) peut avoir n'importe quelle longueur sauf zéro : seule son orientation compte. `distance` et `maxDist` sont en mètres.

### Raycasts

Lancez des rayons pour la détection de coups (détection du sol, ligne de vue, etc.) :

```ts check
import { onUpdate } from '@gwenjs/core/system'
import { defineCollisions, usePhysics3D } from '@gwenjs/physics3d'

declare const player: { x: number; y: number; z: number }
// Le rayon part de l'intérieur du joueur : son collider prend `Groups.player`
const Groups = defineCollisions({ player: ['terrain'], terrain: [] })
const physics = usePhysics3D()

onUpdate(() => {
  const hit = physics.castRay(
    { x: player.x, y: player.y + 0.1, z: player.z },
    { x: 0, y: -1, z: 0 },
    0.5,
    { groups: [Groups.terrain] },
  )
  if (hit) {
    console.log('On ground, distance:', hit.distance)
    console.log('Hit point:', hit.point)
  }
})
```

`castRay(origin, direction, maxDist, opts?)` renvoie le `RayHit` le plus proche (`entity`, `distance`, `normal`, `point`) ou `null`. `opts` accepte `solid`, plus les [filtres de requête](#filtres-de-requete).

### Shape Casts

Lancez une forme (boîte, sphère, capsule) pour vérifier les collisions le long d'un chemin :

```ts check
import { onUpdate } from '@gwenjs/core/system'
import { defineCollisions, usePhysics3D } from '@gwenjs/physics3d'

// La sphère part du joueur : son collider prend `Groups.player`
const Groups = defineCollisions({ player: ['terrain'], enemy: ['terrain'], terrain: [] })
const physics = usePhysics3D()

onUpdate(() => {
  const hit = physics.castShape(
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 0, z: 0, w: 1 },
    { x: 1, y: 0, z: 0 },
    { type: 'sphere', radius: 0.5 },
    10,
    { groups: [Groups.terrain, Groups.enemy] },
  )
  if (hit) {
    console.log('Obstacle ahead at distance:', hit.distance)
  }
})
```

`castShape` renvoie le premier `ShapeHit` ou `null`. `witnessA` est sur le collider touché, en espace monde : c'est le même point que `point`. `witnessB` est sur la forme déplacée, dans son espace local (avant sa rotation et sa position).

### Chevauchements

Vérifiez ce qui chevauche actuellement une forme :

```ts check
import { onUpdate } from '@gwenjs/core/system'
import { defineCollisions, usePhysics3D } from '@gwenjs/physics3d'

declare const explosionPos: { x: number; y: number; z: number }
// Les murs prennent `Groups.terrain` : la requête ne le liste pas
const Groups = defineCollisions({ player: ['terrain'], enemy: ['terrain'], terrain: [] })
const physics = usePhysics3D()

onUpdate(() => {
  const inBlast = physics.overlapShape(
    explosionPos,
    { x: 0, y: 0, z: 0, w: 1 },
    { type: 'sphere', radius: 5 },
    { groups: [Groups.enemy, Groups.player] },
  )
  inBlast.forEach((entityId) => {
    console.log('Entity in blast radius:', entityId)
  })
})
```

### Slots par pas

`useRaycast`, `useShapeCast` et `useOverlap` enregistrent une requête une seule fois. Le plugin l'exécute après chaque pas physique et écrit la réponse dans le handle : `onUpdate` n'a plus qu'à le lire :

```ts check
import { defineActor, definePrefab, useTransform3D } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'
import { useRaycast } from '@gwenjs/physics3d'

export const GroundSensor = defineActor(definePrefab([]), () => {
  const transform = useTransform3D()
  const origin = { x: 0, y: 0, z: 0 }
  const ground = useRaycast({
    origin: () => {
      origin.x = transform.world.x
      origin.y = transform.world.y + 0.1
      origin.z = transform.world.z
      return origin
    },
    direction: { x: 0, y: -1, z: 0 },
    maxDist: 0.5,
  })
  onUpdate(() => {
    if (ground.hit) console.log('On ground, distance:', ground.distance)
  })
})
```

Le handle expose `hit`, `entity`, `distance`, `normal` et `point` (`useShapeCast` ajoute `witnessA` et `witnessB` ; `useOverlap` expose `count` et `entities`). Un tir manqué, une entité touchée détruite, `dispose()` et l'arrêt du moteur le remettent à zéro : `hit` vaut `false` et `count` vaut `0`. Les vecteurs et le tableau `entities` sont réutilisés à chaque pas : copiez ce que vous gardez. Un slot créé dans un acteur, un système ou un plugin est libéré à la fin de cette portée. Dans `engine.run()`, appelez `dispose()`. Une requête refusée, ou un callback qui lève, compte comme un tir manqué pour ce pas, et son erreur est signalée sur `engine.errors`.

### Filtres de requête

`castRay`, `castShape`, `overlapShape`, `useRaycast`, `useShapeCast` et `useOverlap` prennent aussi deux filtres :

- `groups` : les groupes que la requête voit, sous forme de `PhysicsGroup` ou de liste. Un collider est vu quand son `group` y figure, ou quand il n'en a pas. `[]` désigne tous les groupes.
- `ignore` : une entité dont le corps est sauté. Une entité détruite, ou sans corps, ne saute rien.

Un composable lit `groups` une seule fois, à son appel, et `ignore` à chaque pas.

`projectPoint` prend aussi `groups`, mais pas `ignore`.

```ts check
import { defineCollisions, usePhysics3D, useRaycast } from '@gwenjs/physics3d'
import type { EntityId } from '@gwenjs/schema'

declare const self: EntityId

const Groups = defineCollisions({ player: ['ground'], ground: [] })

const at = { x: 0, y: 1, z: 0 }
const down = { x: 0, y: -1, z: 0 }

// Un rayon qui traverse son propre acteur
const ground = useRaycast({
  origin: () => at,
  direction: down,
  maxDist: 2,
  groups: [Groups.ground],
  ignore: self,
})

// Les mêmes filtres sur une requête ponctuelle
const hit = usePhysics3D().castRay(at, down, 2, { groups: Groups.ground, ignore: self })
```

## Articulations

Connectez deux corps avec des contraintes physiques :

```ts check
import { useJoint } from "@gwenjs/physics3d";
import type { EntityId } from "@gwenjs/schema";

declare const frame: EntityId;
declare const panel: EntityId;

useJoint({
  bodyA: frame,
  bodyB: panel,
  type: "revolute", // fixed, revolute, prismatic, ball, spring
  anchorA: { x: 0, y: 1, z: 0 },
  anchorB: { x: 0, y: -1, z: 0 },
  limits: [-Math.PI / 2, Math.PI / 2],
});
```

Types d'articulations :
- `'fixed'` — Soudure rigide, aucun mouvement relatif
- `'revolute'` — Charnière, rotation autour d'un axe
- `'prismatic'` — Glissière, mouvement le long d'un axe
- `'ball'` — Rotation libre autour de l'ancrage
- `'spring'` — Lien élastique avec une longueur au repos

Dans la factory d'un acteur, l'articulation est créée à la fin de la factory : les corps peuvent être déclarés sous `useJoint`. Ailleurs, elle est créée tout de suite, dans les `enter` et `exit` d'un état aussi. Les options sont lues à l'appel. `handle.id` vaut `0xffffffff` tant que l'articulation n'existe pas. Dans une factory, une articulation refusée fait lever le spawn.

`axis` donne la direction d'une `revolute` ou d'une `prismatic`. Quand `axis` est donné, un champ absent de `axis` vaut 0. Sans `axis` ou avec `{}`, c'est l'axe y. Un axe de zéros est envoyé tel quel : x pour une glissière, y pour une charnière. Une articulation est perdue après `disable()` puis `enable()` d'un de ses corps : recréez-la.

Une articulation dont un ancrage, un axe, un ressort, une valeur de moteur ou une limite est NaN ou infini lève `PHYSICS3D:INVALID_JOINT`. Voir [Erreurs](/fr/api/physics3d#erreurs).

### Moteurs

`setMotorVelocity(velocity, maxForce)` demande une vitesse. `setMotorPosition(target, stiffness, damping)` tire vers une cible.

| Argument | `revolute` (charnière) | `prismatic` (glissière) |
|---|---|---|
| `velocity` | rad/s | m/s |
| `maxForce` | N·m | N |
| `target` | radians | mètres |
| `stiffness` | 1/s² | 1/s² |
| `damping` | 1/s | 1/s |

Un ascenseur, sur une glissière verticale :

```ts check
// A lift: a platform on a vertical slider, over a static base.
import { useJoint } from "@gwenjs/physics3d";
import type { EntityId } from "@gwenjs/schema";

declare const base: EntityId;
declare const platform: EntityId; // A dynamic body of about 10 kg: 100 N.

const lift = useJoint({
  type: "prismatic",
  bodyA: base,
  bodyB: platform,
  anchorA: { y: 1 }, // The slider starts 1 m above the base.
  axis: { x: 0, y: 1, z: 0 },
  limits: [0, 3], // Metres.
});

// Up at 1 m/s, with up to 200 N: more than the weight.
lift.setMotorVelocity(1, 200);
```

Les règles :

- Un moteur sert à `revolute` et `prismatic`.
- `maxForce` est un vrai maximum : il doit dépasser le poids de la charge. Une valeur négative compte pour 0.
- `stiffness` et `damping` ne dépendent pas de la masse.
- La cible d'une charnière va de -PI à PI.
- Une vitesse de 0 tient une glissière dont l'axe passe par le centre de sa charge. Sur une charnière avec un bras, ou une glissière dont la charge est à côté de l'axe, elle ne fait que freiner.
- Pour la tenir, utilisez `setMotorPosition(target, 10_000, 2_000)` (avec un bras de 2 m, une charnière plie d'environ 0,04 rad ; une raideur de 100 ne la tient pas) ou `limits`, qui tiennent exactement.
- Un moteur qui pousse garde ses corps éveillés : une porte motorisée contre sa butée ne s'endort jamais.
- Avec une raideur et un amortissement de 0, `setMotorPosition` freine une charnière et ne pousse pas une glissière.

## Groupes de collision

`defineCollisions` crée une table de groupes. Chaque clé est un groupe, et sa liste nomme les groupes qu'il touche. Chaque collider 3D prend un `group` ; un compound en prend un seul pour toutes ses formes. Les appels de service `addCollider`, `addCompoundCollider`, `rebuildMeshCollider` et `bulkSpawnStaticBoxes` le prennent aussi.

```ts
import { defineCollisions } from '@gwenjs/physics3d'

export const Groups = defineCollisions({ player: ['ground'], enemy: ['ground'], ground: [] })

// Dans un acteur
useBoxCollider({ w: 1, h: 2, group: Groups.player })
```

`setGroup(group)`, sur le handle d'un composable de collider, change ce qu'il touche, à tout moment. Il remplace son `group` ; sur un compound, `colliders[i].setGroup` ne change que cette forme.
Un contact qui n'a plus de lien se termine au pas suivant. Le groupe reste après `enabled`, `disable()`, `enable()` et une réutilisation du pool ; après `remove()`, l'appel ne fait rien.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { defineCollisions, onContact, useBoxCollider } from "@gwenjs/physics3d";

const Groups = defineCollisions({ hero: ["ground", "enemy"], ghost: ["ground"], enemy: [], ground: [] });

export const HeroActor = defineActor(definePrefab([]), () => {
  const hero = useBoxCollider({ w: 1, h: 2, d: 1, group: Groups.hero });
  onContact((other, contact) => {
    if (contact.otherGroup === Groups.enemy) console.log("hit an enemy", other);
  });
  return { vanish: () => hero.setGroup(Groups.ghost) };
});
```

- Un seul côté du lien suffit : `ground` ne liste rien et retient quand même `player`.
- Un groupe ne se touche lui-même que s'il se liste.
- Deux groupes sans lien se traversent, sans événement de contact ni de capteur.
- Un collider sans `group` touche tous les groupes.
- Une table contient 32 groupes au plus.
- Un monde peut utiliser plusieurs tables. Il contient 32 groupes en tout, et le 33e est refusé.

Une requête prend aussi un groupe, dans `groups`, seul ou dans une liste. Elle voit les colliders de ce `group`, quoi qu'ils touchent, et ceux sans `group`, présents dans tous les groupes.

```ts check
import { defineCollisions, usePhysics3D } from "@gwenjs/physics3d";

const Groups = defineCollisions({ player: ["ground"], enemy: ["ground"], ground: [] });

export function enemyAhead(at: { x: number; y: number; z: number }): boolean {
  const ahead = { x: 1, y: 0, z: 0 };
  return usePhysics3D().castRay(at, ahead, 10, { groups: [Groups.enemy] }) !== null;
}
```

### Mélanger les groupes d'un paquet et de votre jeu

Un paquet peut vous donner sa table, et une liste de votre table peut nommer ses groupes. Ici, une caisse du jeu repose sur le sol d'un kit, et le héros et les ennemis du kit la cognent :

```ts check
import { defineCollisions } from "@gwenjs/physics3d";

// `Kit` vient d'un paquet : cette table n'est pas celle du jeu.
const Kit = defineCollisions({ hero: ["ground", "enemy"], enemy: ["ground"], ground: [] });

export const Groups = defineCollisions({ crate: [Kit.hero, Kit.enemy, Kit.ground, "crate"] });
```

`linkGroups(a, b)` lie deux groupes quand le jeu ne possède aucune des deux tables, comme le héros d'un paquet et l'ennemi d'un autre :

```ts check
import { defineCollisions, linkGroups } from "@gwenjs/physics3d";

// Deux paquets qui ne se connaissent pas.
const Heroes = defineCollisions({ hero: ["ground"], ground: [] });
const Foes = defineCollisions({ enemy: ["ground"], ground: [] });

// En haut d'un fichier, à côté de la table de votre jeu.
linkGroups(Heroes.hero, Foes.enemy);
```

Les règles :

- Un lien n'est pas une appartenance. Une caisse qui ne liste que `Kit.ground` s'y pose, mais le héros du kit la traverse, et une requête sur `Kit.ground` ne la voit pas. La table complète est `crate: [Kit.hero, Kit.enemy, Kit.ground, "crate"]`.
- Un collider sans groupe touche tous les groupes. Donnez un groupe à votre caisse, sinon elle prend les pièces.
- Un monde contient 32 groupes, toutes tables confondues. Le 33e est refusé.
- Appelez `linkGroups` avant de créer les corps. Un collider créé avant l'appel garde ce qu'il avait : `setGroup` avec le même groupe le rafraîchit.

Dans un monde 3D, une requête avec `groups: []` voit tous les colliders. Dans un monde 2D, elle n'en voit aucun.

## En pratique

### Contrôleur de personnage 3D

Utilisez `useCharacterController` : il franchit pentes et marches, donne le sol et suit les plateformes mobiles. Voir [Contrôleur de personnage](/fr/physics/character-controller).

### Colliders de mesh avec BVH

Pour un terrain complexe, utilisez un BVH pré-balisé pour l'efficacité :

```ts
// gwen.config.ts — activer le pré-baking BVH via la sous-clé vite du module
import physics3d from '@gwenjs/physics3d/module'

export default defineConfig({
  modules: [physics3d({ vite: { bvhPrebake: true } })],
})

// Dans l'acteur — le plugin Vite remplace le chemin par un handle BVH pré-compilé
const TerrainActor = defineActor(TerrainPrefab, () => {
  useStaticBody()
  useMeshCollider('./models/terrain.glb')  // chemin remplacé par le plugin Vite
})
```

Le chemin doit être un littéral de chaîne dans l'appel, ou un identifiant lié par `const` à un tel littéral visible à l'appel (la même portée ou une portée englobante du même module ; un nom aussi déclaré avec `var`, `enum`, `namespace` ou `import name =` n'est pas suivi), les options (s'il y en a) un littéral d'objet écrit dans l'appel sans spread ni clé calculée, et `mesh` (s'il y en a) un littéral de chaîne. Sans `vite.bvhPrebake: true`, ou avec un chemin tenu dans un `let`, un paramètre ou un import, un objet d'options variable (`const opts: GlbMeshColliderOptions = { friction: 1 }`) ou un `mesh` qui n'est pas un littéral de chaîne, le chemin reste dans le code et l'appel lève `PHYSICS3D:INVALID_SHAPE`.

## Sous le capot

### Options du corps

**Corps dynamique (`DynamicBodyOptions<"3d">`) :**
- `mass?: number` — Masse totale en kg, formes comprises (défaut: 1)
- `gravityScale?: number` — Multiplicateur de gravité (défaut: 1)
- `linearDamping?: number` — Amortissement de la vélocité (défaut: 0)
- `angularDamping?: number` — Amortissement de la rotation (défaut: 0)
- `ccdEnabled?: boolean` — Détection de collision continue (défaut: false). Un corps rapide s'arrête déjà sur les corps statiques ; l'option l'arrête aussi sur les corps cinématiques et dynamiques, pas sur un autre corps qui l'a.
- `fixedRotation?: boolean` — Verrouiller la rotation (défaut: false)
- `initialPosition?: Partial<Vec3>` — Position initiale
- `initialRotation?: Partial<Quat>` — Rotation initiale
- `initialLinearVelocity?: Partial<Vec3>` — Vélocité initiale
- `initialAngularVelocity?: Partial<Vec3>` — Vélocité angulaire initiale
- `quality?: QualityPreset` — `'low'`, `'medium'`, `'high'` ou `'esport'` (défaut : `'medium'`)
- `material?`, `isSensor?` — Non appliqués : réglez-les sur chaque forme

**Corps cinématique (`KinematicBodyOptions<"3d">`) :**
- `initialPosition?: Vec3`
- `initialRotation?: Quat`
- `fixedRotation?` — Quand c'est vrai, les appels de vélocité angulaire sont ignorés

`useStaticBody` accepte `StaticBodyOptions<"3d">` : `material` et `isSensor` ne sont pas appliqués. Posez un `group` sur chaque collider, heightfield compris.

### Application des forces

Les corps dynamiques ont plusieurs façons d'appliquer des forces :

```ts
const body = useDynamicBody()

// Définir la vélocité directement (m/s)
body.setVelocity(5, 0, 0)

// Appliquer une impulsion (N·s) — changement de vélocité instantané
body.applyImpulse(0, 10, 0)

// Appliquer une force (N) — newtons, appliquée comme force × dt à chaque frame. L'appeler chaque frame.
// Une force appliquée dans `onUpdate` est vidée à la frame suivante, après le pas physique de cette frame.
body.applyForce(0, 20, 0)

// Appliquer un couple (N·m) — l'appeler dans `onUpdate` ; appliqué comme couple × dt de cette mise à jour.
body.applyTorque(1, 0, 0)

// Vélocité actuelle et vélocité angulaire
const vel = body.velocity
const angVel = body.angularVelocity
```

### Préchargement des colliders de mesh

Pour les grands colliders de mesh, préchargez le BVH pour éviter les saccades pendant le jeu. Avec `vite.bvhPrebake: true`, passez un chemin `.glb` relatif écrit comme littéral de chaîne : le build pré-calcule le fichier et réécrit l'appel avec l'url du `.bin` obtenu (`mesh` est la seule option, comme dans `useMeshCollider`). Sinon, passez l'url d'un fichier `.bin` pré-calculé que vous servez. Un chemin `.glb` que le build n'a pas réécrit lève `PHYSICS3D:INVALID_SHAPE`.

```ts check
import type { GwenEngine } from '@gwenjs/core'
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { defineCollisions, preloadMeshCollider, useMeshCollider, useStaticBody } from '@gwenjs/physics3d'

declare const engine: GwenEngine

const Groups = defineCollisions({ player: ['ground'], ground: [] })

// L'appel exige un moteur courant. Sinon il lève
// GwenContextError CORE:OUTSIDE_ENGINE_CONTEXT.
// Un chemin .glb est pré-calculé par le build (vite.bvhPrebake) et devient l'url du .bin.
const terrainBvh = engine.run(() => preloadMeshCollider('./models/terrain.glb'))
// Ou l'url d'un .bin pré-calculé que vous servez :
const servedBvh = engine.run(() => preloadMeshCollider('/bvh/terrain.bin'))
await terrainBvh.ready

// Plus tard, dans un acteur :
export const TerrainActor = defineActor(definePrefab([]), () => {
  useStaticBody()
  useMeshCollider(terrainBvh, { friction: 0.8, group: Groups.ground })  // Pas de second téléchargement
})
```

## Résumé de l'API

### Composables

| Fonction | Retours | Objectif |
|---|---|---|
| `useStaticBody(opts?)` | `StaticBodyHandle` | Corps statique (immobile). |
| `useDynamicBody(opts?)` | `DynamicBodyHandle` | Corps entièrement simulé. |
| `useKinematicBody(opts?)` | `KinematicBodyHandle` | Corps piloté manuellement. |
| `useBoxCollider(opts)` | `BoxColliderHandle` | Collider en forme de boîte. |
| `useSphereCollider(opts)` | `SphereColliderHandle` | Collider de sphère. |
| `useCapsuleCollider(opts)` | `CapsuleColliderHandle` | Collider en capsule. |
| `useConvexCollider(opts)` | `ConvexColliderHandle3D` | Collider enveloppe convexe. |
| `useCompoundCollider(opts)` | `CompoundColliderHandle3D` | Plusieurs formes combinées. |
| `useMeshCollider(opts)` | `MeshColliderHandle3D` | Collider de mesh triangulaire. |
| `useHeightfieldCollider(opts)` | `HeightfieldColliderHandle3D` | Collider heightfield. |
| `useRaycast(opts)` | `UseRaycastHandle` | Slot de raycast. Le pas physique écrit le handle après chaque pas, avec la réponse de `castRay`. |
| `useShapeCast(opts)` | `UseShapeCastHandle` | Slot de shape cast. Le pas physique écrit le handle après chaque pas, avec la réponse de `castShape`. |
| `useOverlap(opts)` | `UseOverlapHandle` | Slot de chevauchement. Le pas physique écrit le handle après chaque pas, avec la réponse de `overlapShape`. |
| `useJoint(opts)` | `UseJointHandle` | Articulation de contrainte physique. |

### Gestionnaires d'événements

| Fonction | Signature du callback | Objectif |
|---|---|---|
| `onContact(callback)` | `(other: EntityId, contact: Contact3D) => void` | Dans un acteur, quand un contact solide de l'acteur commence. |

### Méthodes du handle de corps

**DynamicBodyHandle :**
- `get velocity(): Vec3` — Vélocité linéaire actuelle.
- `get angularVelocity(): Vec3` — Vélocité angulaire actuelle.
- `setVelocity(vx, vy, vz): void` — Définir la vélocité.
- `applyForce(fx, fy, fz): void` — Newtons, appliquée comme force × dt à chaque frame. L'appeler chaque frame. Une force appliquée dans `onUpdate` est vidée à la frame suivante, après le pas physique de cette frame.
- `applyImpulse(ix, iy, iz): void` — Appliquer une impulsion instantanée.
- `applyTorque(tx, ty, tz): void` — Couple en N·m. L'appeler dans `onUpdate` : il est appliqué comme couple × dt de cette mise à jour.
- `enable(): void` — Réactiver si désactivé.
- `disable(): void` — Supprimer de la simulation.
- `get active(): boolean` — Si le corps est actif.
- `get bodyId(): number` — Identifiant unique.

**KinematicBodyHandle :** Similaire, mais sans les méthodes force/impulsion/torque. `moveTo` vise une pose : il y est après le pas suivant. Pour l'y mettre tout de suite, utilisez `usePhysics3D().setBodyState(id, { position })`.

### Types

- `Vec3` — `{ x: number, y: number, z: number }`
- `CollisionContact` — `{ entityA: bigint, entityB: bigint, aColliderId?: number, bColliderId?: number, started: boolean }`
- Diverses handles de collider avec `colliderId`, `isSensor`, `remove()`, etc.
- `UseRaycastHandle` — Propriétés de hit et `dispose()`
- `UseShapeCastHandle` — Similaire au raycast
- `UseOverlapHandle` — `entities: bigint[]`
- `UseJointHandle` — `dispose(): void`
