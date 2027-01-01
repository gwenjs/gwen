---
title: Composables Physics 2D
description: API centré sur les composables pour la physique de corps rigides 2D dans GWEN avec Rapier2D.
---

# Composables Physics 2D

**Package:** `@gwenjs/physics2d`

Les composables physiques sont des fonctions composables appelées à l'intérieur de `defineActor()` qui ajoutent la dynamique des corps rigides et les collisions aux acteurs. Ils fonctionnent en parfaite harmonie avec le graphe de scène — chaque acteur obtient son propre corps physique, et les événements comme les collisions sont envoyés par entité.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useCapsuleCollider, useDynamicBody } from "@gwenjs/physics2d";
import type { CapsuleColliderHandle, DynamicBodyHandle } from "@gwenjs/physics2d";

const Position = defineComponent({
  name: "DocsPhysics2dComposablePos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const CratePrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

export const CrateActor = defineActor(CratePrefab, () => {
  const body: DynamicBodyHandle = useDynamicBody({ mass: 1, fixedRotation: true });
  useBoxCollider({ w: 50, h: 50 });
  void body;
});

export const ZoneActor = defineActor(CratePrefab, () => {
  const zone: CapsuleColliderHandle = useCapsuleCollider({ radius: 20, height: 60 });
  void zone;
});
```

## Configuration du module

Toutes les options sont passées dans l'appel du module, dans `gwen.config.ts` :

```typescript
// gwen.config.ts
import physics2d from '@gwenjs/physics2d/module'

export default defineConfig({
  modules: [
    physics2d({
      pixelsPerMeter: 50,
      qualityPreset: 'medium',
    }),
  ],
})
```

| Option | Type | Défaut | Description |
|---|---|---|---|
| `pixelsPerMeter` | `number` | `50` | Unités monde dans un mètre, par monde. Toute longueur, vitesse et force est en unités monde (pixels à zoom 1), pas en mètres. Fini et supérieur à 0. `usePhysics2D().pixelsPerMeter` le lit, en lecture seule |
| `gravity` | `{ x?: number; y?: number }` | `{ x: 0, y: +490.5 }` | Gravité en unités monde par seconde carrée : 9.81 × `pixelsPerMeter` en Y. Un axe absent vaut 0 en X |
| `maxLinearVelocity` | `number` | `20000` | Plafond de vitesse linéaire en unités monde par seconde (400 × `pixelsPerMeter`). Aussi le plafond Rapier après chaque sous-pas. Un corps dynamique plus rapide est ramené à ce plafond et reste actif |
| `suspectWarnings` | `boolean` | `true` | `false` coupe les avertissements dev `PHYSICS2D:SUSPECT_COLLIDER_SIZE`, `PHYSICS2D:SUSPECT_GRAVITY`, `PHYSICS2D:TRANSFORM_OWNED_BY_BODY` et `PHYSICS2D:TILEMAP_KEY_SHARED` pour ce monde. Voir [unités du monde](/fr/api/physics2d#unites-du-monde) |
| `maxEntities` | `number` | `10_000` | Nombre max d'entités physiques |
| `qualityPreset` | `'low' \| 'medium' \| 'high' \| 'esport'` | `'medium'` | Préréglage de qualité physique |
| `eventMode` | `'pull' \| 'hybrid'` | `'pull'` | Mode de lecture des événements de collision |
| `coalesceEvents` | `boolean` | `true` | Fusionne les événements d'une paire de colliders en un pas de physique : le premier, et le dernier quand il est de l'autre sorte. `false` donne chaque traversée |
| `ccdEnabled` | `boolean` | auto | Détection de collision continue (par défaut : activée à `'high'`/`'esport'`). Un corps rapide s'arrête déjà sur les corps statiques ; l'option l'arrête aussi sur les corps cinématiques et dynamiques. L'option d'un corps l'emporte. Deux corps dynamiques rapides qui prennent tous deux l'option du monde se traversent, comme deux corps avec leur propre `ccdEnabled: true`. Rapide : plus de la moitié de son épaisseur en un pas |
| `debug` | `boolean` | `false` | Activer le renderer de débogage |

:::tip Plugin Vite
`physics2dVitePlugin` est supprimé. Une config Vite manuelle exige le module physics et `gwen()` dans la config Vite.
:::

## Un niveau avec sa propre gravité

`useGravity(options)` donne au monde la gravité d'une scène. Appelez-le dans la factory de `defineScene`.

```ts check
import { useHook } from "@gwenjs/core";
import { defineScene } from "@gwenjs/core/scene";
import { useGravity } from "@gwenjs/physics2d";

export const Moon = defineScene("docs-physics2d-moon", () => {
  const gravity = useGravity({ y: 80 }); // unités du monde par seconde au carré

  // Plus tard, quand un corps entre dans un capteur : tout tombe vers le haut.
  useHook("physics:sensor:changed", (_entity, _sensor, state) => {
    if (state.isActive) gravity.set({ y: -80 });
  });
});
```

- Les options sont `{ x?, y? }`, en unités du monde par seconde au carré. Un axe omis est celui de `gravity` dans la configuration, pour `set` aussi : `set` donne une valeur entière.
- La gravité tient du `onEnter` de la scène jusqu'à ce qu'on la quitte. Une scène gardée endormie la rend, et la reprend à son réveil.
- La dernière scène entrée l'emporte. Un overlay avec sa propre gravité remplace celle de la scène du dessous jusqu'à sa fermeture. Sans aucune scène, la configuration s'applique.
- Un héros cinématique ajoute sa propre gravité : passez le même nombre aux deux.
- `gravityScale` multiplie toujours.
- Une plateforme à sens unique et un personnage suivent le signe de Y. Avec une gravité vers le haut, une plateforme à sens unique retient par dessous, et un personnage se tient sous les plafonds. Avec une gravité de 0 en Y, une plateforme à sens unique retient son côté +Y, comme avec la configuration.
- Un nombre non fini lève [`PHYSICS2D:INVALID_GRAVITY`](/fr/api/physics2d#usegravity-options).

## Comportement Rapier 0.36

Rapier limite la vitesse linéaire après chaque sous-pas du solveur. Le plafond par défaut est 400 × `pixelsPerMeter` unités monde par seconde (20000 à 50). `maxLinearVelocity` règle le plafond de GWEN et ce plafond Rapier (`set_max_linear_velocity` dans `crates/gwen-core/src/physics2d/world.rs` et `crates/gwen-core/src/physics3d/world.rs`). Un nouveau monde 2D part de 400 fois son unité de longueur, un monde 3D de 400 (`DEFAULT_MAX_LINEAR_VELOCITY` dans `crates/gwen-core/src/physics2d/world.rs` et `crates/gwen-core/src/physics3d/world.rs`). Une valeur non finie, nulle ou négative est refusée et les deux plafonds restent.

Un corps s'endort après une demi-seconde sous le seuil de sommeil (`default_time_until_sleep` dans `rapier3d-0.36.1/src/dynamics/rigid_body_components.rs`, le test `a_resting_box_sleeps_after_half_a_second` dans `crates/gwen-core/tests/physics3d_rapier_036.rs`). Une île s'endort une fois que chaque corps qui la compose est éligible (le test `an_island_sleeps_only_when_every_body_is_eligible` dans `crates/gwen-core/tests/physics3d_rapier_036.rs`).

Avec un sous-pas de CCD, une boîte dynamique rapide ne traverse pas un mur fixe mince, même si son propre drapeau CCD est éteint (le test `low_preset_does_not_tunnel_a_fast_box` dans `crates/gwen-core/tests/physics2d_rapier_036.rs`). Le préréglage Low garde ce sous-pas (`solver_config` dans `crates/gwen-core/src/physics_common/quality.rs`). Zéro sous-pas coupe cette CCD, et la même boîte traverse le mur (le test `ccd_off_with_zero_substeps_tunnels` dans `crates/gwen-core/src/physics2d/world.rs`).

Des itérations de solveur en plus ajoutent des sous-pas pour toute l'île qui contient le corps. En 2D, `additionalSolverIterations` est stocké à 16 au plus (`additionalSolverIterations` dans `packages/physics2d/src/types/api.ts`, `MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` dans `crates/gwen-core/src/physics2d/world.rs`). En 3D, `set_body_solver_iterations` utilise le même plafond 0–16 (`MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS` et `set_body_solver_iterations` dans `crates/gwen-core/src/physics3d/world.rs`). 0 n'ajoute aucun sous-pas. 17 et au-dessus sont stockés comme 16. Le plugin physics3d invoque `physics3d_set_body_solver_iterations` seulement quand le nombre choisi est supérieur à 0 (`QUALITY_ITER_MAP` dans `packages/physics3d/src/plugin/body-management.ts`).

## Les bases

Déclarez la physique à l'intérieur de `defineActor()` — une fois par type d'acteur. Les composables lisent le contexte de l'acteur automatiquement.

```ts
import { defineActor, definePrefab } from '@gwenjs/core/actor'
import { onUpdate } from '@gwenjs/core/system'
import { onContact, useBoxCollider, useDynamicBody } from '@gwenjs/physics2d'

const PlayerPrefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }])

export const PlayerActor = defineActor(PlayerPrefab, () => {
  useDynamicBody({ gravityScale: 1 })
  useBoxCollider({ w: 50, h: 50 })

  onContact((other) => {
    console.log('Hit', other)
  })

  onUpdate(() => {
    // Update player logic each frame
  })
})
```

Le module fait automatiquement :
- Enregistre le corps avec la simulation physique
- Met les formes de l'acteur sur son corps
- Envoie les événements de collision aux callbacks abonnés
- Nettoie quand l'acteur disparaît

## Corps et formes {#body-and-shapes}

- Un acteur a au plus un composable de corps ; aucun veut dire statique. Un second lance `PHYSICS2D:BODY_ALREADY_EXISTS`.
- Ce corps prend autant de formes qu'il veut, dans n'importe quel ordre.
- Un corps sans forme ne touche rien.
- Une `mass` donnée est la masse totale du corps. Les formes donnent son centre et sa rotation.
- Un capteur sans `density` ne donne rien des trois, voir [Donner un poids à une zone](#zone-weight).

Un corps dynamique avec une capsule et une boîte capteur au pied :

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useCapsuleCollider, useDynamicBody } from "@gwenjs/physics2d";

export const Player = defineActor(definePrefab([]), () => {
  useDynamicBody({ fixedRotation: true });
  useCapsuleCollider({ radius: 8, height: 32, friction: 0 });
  const foot = useBoxCollider({ w: 12, h: 4, offsetY: 18, sensor: true });
  void foot;
});
```

Un ascenseur cinématique avec une boîte à sens unique :

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useKinematicBody } from "@gwenjs/physics2d";

export const Lift = defineActor(definePrefab([]), () => {
  const lift = useKinematicBody();
  useBoxCollider({ w: 96, h: 12, oneWay: true });
  void lift;
});
```

Un capteur signale tous les types de corps, sol statique compris. Filtrez avec `group`.

Une boîte capteur seule, statique :

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics2d";

export const Zone = defineActor(definePrefab([]), () => {
  useBoxCollider({ w: 200, h: 200, sensor: true });
});
```

## Corps

Choisissez selon la façon dont le corps doit se déplacer :

| Composable | Cas d'usage |
|---|---|
| `useDynamicBody(opts?)` | Entièrement simulé : affecté par la gravité, les forces et les collisions. À utiliser pour les personnages, les objets, les projectiles. |
| `useKinematicBody(opts?)` | Piloté manuellement : se déplace sur commande, pousse les corps dynamiques. À utiliser pour les plateformes, les ascenseurs, les portes coulissantes. |
| `useStaticBody()` | Ne bouge jamais : ancré dans l'espace. À utiliser pour le terrain, les murs, les obstacles immobiles. |

Un corps démarre à la pose du transform de l'acteur, et un corps `dynamic` ou `kinematic` possède cette pose ensuite. Déplacez un corps avec `teleport(x, y)`, pas en écrivant le transform. `moveTo` d'un corps cinématique prend des unités monde, sous un parent aussi. Voir [pose et possession](/fr/api/physics2d#pose-and-ownership). Un corps `kinematic` réutilisé démarre à l'arrêt : ses vitesses sont nulles à chaque `acquire` du pool, et une vitesse posée dans `onReset` est conservée.

Un corps `useKinematicBody` est construit au retour de la factory, ou à un premier usage du corps dans celle-ci. Une libération du pool le gèle jusqu'à l'acquisition suivante.

```ts
// Caisse en chute libre entièrement simulée
const CrateActor = defineActor(CratePrefab, () => {
  useDynamicBody({ mass: 5, linearDamping: 0.1 })
  useBoxCollider({ w: 50, h: 50 })
})

// Plateforme qui se déplace sur commande
const PlatformActor = defineActor(PlatformPrefab, () => {
  const body = useKinematicBody()
  onUpdate(() => {
    body.setVelocity(50, 0) // Se déplacer vers la droite à vitesse constante
  })
})

// Rocher rond immobile
const GroundActor = defineActor(GroundPrefab, () => {
  useStaticBody()
  useSphereCollider({ radius: 64 })
})
```

## Colliders

`useBoxCollider`, `useSphereCollider`, `useCapsuleCollider`, `usePolygonCollider` et `usePolylineCollider` ajoutent leur forme au corps de l'acteur. Avec `useDynamicBody` ou `useKinematicBody`, ce corps est dynamique ou cinématique, avec `useStaticBody` il est statique. Un corps dynamique n'a pas de forme à lui. Une plateforme à sens unique ne retient les corps que par le dessus, le côté opposé à la gravité. Si la plateforme est tournée, ce côté tourne avec elle. L'angle de l'autre corps ne compte pas.

| Composable | Forme |
|---|---|
| `useBoxCollider(opts)` | Rectangle aligné sur les axes. Parfait pour les personnages, les caisses, les plateformes. |
| `useCapsuleCollider(opts)` | Capsule (rectangle arrondi). Idéal pour les collisions de personnages lisses. |
| `useSphereCollider(opts)` | Cercle. Parfait pour les balles, les explosions, les obstacles ronds. |
| `usePolygonCollider(opts)` | Polygone convexe. Pour les pentes et les formes particulières. |
| `usePolylineCollider(opts)` | Ligne ouverte passant par des points. Pour les collines et les autres sols. |

```ts
// Personnage avec collider en capsule
const CharacterActor = defineActor(CharacterPrefab, () => {
  useCapsuleCollider({ radius: 25, height: 100 })
})

// Balle avec collider capteur (chevauchement uniquement)
const BallActor = defineActor(BallPrefab, () => {
  useSphereCollider({ radius: 12, sensor: true })
})
```

### Polygone et polyligne {#point-colliders}

`usePolygonCollider` et `usePolylineCollider` prennent `points`, une liste de `{ x, y }` en unités monde, par rapport à l'acteur. `offsetX` et `offsetY` les déplacent. Leurs autres options sont celles de `useSphereCollider` sans `radius`.

- Un polygone a 3 points ou plus, dans un sens comme dans l'autre, et se ferme tout seul. Il est convexe : un polygone concave est refusé, pas réparé. Découpez-le en plusieurs polygones.
- Une polyligne est ouverte et a deux faces. Elle demande 2 points différents. Elle n'a pas de masse, une `density` ne lui en donne pas : elle sert de sol à un corps statique ou cinématique.

De mauvais points lèvent `PHYSICS2D:INVALID_BODY_RECORD` à la construction du corps, avec la règle dans le message.

Un corps glisse sur les jointures d'une polyligne. Une polyligne à sens unique marche comme une boîte à sens unique, et une capsule qui saute exactement à travers l'une de ses jointures peut finir dessus.

### Options des colliders

Un collider ne prend aucune échelle, ni celle de l'acteur, ni celle de son parent. L'image la prend. Multipliez les tailles. La place, elle, suit le parent.

**Tous les colliders acceptent :**
- `offsetX?: number` — Décalage X local du collider par rapport au corps (défaut: 0)
- `offsetY?: number` — Décalage Y local du collider par rapport au corps (défaut: 0)
- `group?: PhysicsGroup` — Un groupe de `defineCollisions`, voir [Groupes de collision](#groupes-de-collision)
- `density?: number` — Densité en kg/m², 0 ou plus, 2D seulement (défaut : 1 pour un solide, aucun poids pour un capteur)

`offsetX` et `offsetY` déplacent le collider par rapport au corps, en unités monde. Ils ne déplacent pas le corps, qui démarre à la pose du transform de l'acteur.

**Les colliders boîte, sphère et capsule** sont solides par défaut, et acceptent aussi :
- `sensor?: boolean` — Génère des événements de chevauchement et ne retient rien ; sans `density`, ne pèse rien (défaut : false)
- `friction?: number` — Coefficient de friction (défaut : 0.5)
- `restitution?: number` — Rebond, `0` pour aucun (défaut : 0)
- `oneWay?: boolean` — Ne retient que ce qui vient d'en haut (défaut : false)

Leur handle porte le `colliderId` que rapportent les événements de collision et de capteur, `isSensor`, `enabled`, `setMaterial()`, `setGroup()` et `remove()`. Le corps est construit au retour de la factory. Un appel `usePhysics2D()` sur l'entité dans la factory le construit à cet appel, et une forme déclarée après le rejoint. Dans un pool, chaque vie construit un nouveau corps 2D avec les formes de la factory. Une forme ajoutée par un appel à `usePhysics2D()` a disparu à la vie suivante.

**Collider de boîte :**
- `w: number` — Largeur en unités du monde
- `h: number` — Hauteur en unités du monde

**Collider en capsule :**
- `radius: number` — Rayon en unités du monde
- `height: number` — La hauteur totale en unités du monde, d'un bout à l'autre, comme pour une boîte. Les bouts sont ronds. Sous `2 * radius`, le collider est une boule de rayon `radius`. En 3D, `height` est la longueur du cylindre

**Collider de sphère :**
- `radius: number` — Rayon en unités du monde

### Donner un poids à une zone {#zone-weight}

Un capteur sans `density` ne pèse rien : ni masse, ni centre, ni inertie. Le corps bouge comme sans la zone, avec ou sans `mass`. Donnez une `density` au capteur et il compte :

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider, useDynamicBody, useSphereCollider } from "@gwenjs/physics2d";

export const Magnet = defineActor(definePrefab([]), () => {
  useDynamicBody();
  useBoxCollider({ w: 40, h: 40 });
  useSphereCollider({ radius: 150, sensor: true, density: 0.1 });
});
```

- Sans `mass` sur le corps, la zone ajoute au poids `density` fois sa surface. `density: 1` redonne le poids d'un solide sans `density`.
- Avec une `mass` sur le corps, le poids reste cette `mass`. Une `density` au-dessus de 0 dit seulement que la zone compte, pour le centre et la rotation : chaque forme compte pareil par unité de surface. Une zone à 0 ne change rien.
- Quand rien d'autre ne pèse dans le corps (seulement des capteurs, ou une polyligne à côté), les capteurs sans `density` comptent avec une densité de 1.
- Sans `mass`, `density: 0` est une densité donnée : elle ne pèse rien, même seule, et une impulsion ne déplace alors pas ce corps.
- Un capteur du service ou d'un prefab sans `density` ne pèse rien à côté d'une forme qui pèse.

## Événements

### Contacts

Dans un acteur, appelez `onContact((other, contact) => {})` au début, et `onContactEnd((other) => {})` pour les fins. `onContact` ne s'emploie que dans un acteur : ailleurs il lève `CORE:OUTSIDE_ACTOR_CONTEXT`. Un système ou une scène appelle `onAnyContact((a, b, contact) => {})`. Pour les zones, utilisez `onEnter`, `onExit` et `touching` : voir [Zones de déclenchement](#zones-de-declenchement).

`contact` porte les ids de collider `self` et `otherCollider`, et une normale unitaire. Il est réutilisé : copiez ce que vous gardez. En dev, une lecture plus tard lève `PHYSICS:CONTACT_EXPIRED`. La normale pointe vers l'acteur (dans `onAnyContact`, vers `a`) : sur un sol, `normalY` est sous 0. `contact.otherGroup` est le groupe qu'a `otherCollider` maintenant : `contact.otherGroup === Groups.enemy` dit ce qui a été touché, voir [Groupes de collision](#groupes-de-collision). Une paire avec un capteur n'appelle jamais `onContact`. Un tilemap n'a pas d'entité : `onContact` ne s'exécute pas pour lui, `touching` le compte.

Ordre : `physics:collision`, puis `onContact` et `onAnyContact` d'une paire, puis ceux de la paire suivante, puis `onEnter` / `onExit`.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onContact, useBoxCollider, useDynamicBody } from "@gwenjs/physics2d";

export const Hero = defineActor(definePrefab([]), () => {
  useDynamicBody();
  useBoxCollider({ w: 16, h: 24 });
  onContact((other, contact) => {
    // Le héros est tombé sur `other`, un ennemi : le haut est `-y`.
    if (contact.normalY < -0.7) console.log("stomped", other);
  });
});
```

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics2d";

export const Coin = defineActor(definePrefab([]), () => {
  const coin = useBoxCollider({ w: 16, h: 16, sensor: true });
  coin.onEnter((other) => console.log("taken by", other));
});
```

`coalesceEvents` est actif par défaut. En un pas de physique, les événements d'une paire de colliders sont fusionnés : le premier est gardé, et le dernier quand il est de l'autre sorte. Ainsi `end, start, end` donne `end`. `onContact` s'exécute aux débuts qui restent, et `onContactEnd` aux fins. `coalesceEvents: false` donne chaque traversée.

Avec `coalesceEvents: false`, un corps très rapide qui traverse un capteur peut démarrer ou terminer la même paire plus d'une fois en un pas. `dedupeContactsByPair`, de `@gwenjs/physics2d/helpers/contact`, garde le premier événement de chaque sorte : `end, start, end` donne `end, start`. Ce helper 2D compare seulement les ids de collider : deux paires de corps avec les mêmes ids comptent pour une seule paire. Servez-vous-en pour réagir une fois par paire, jamais pour savoir si deux corps se touchent encore. Pour le savoir, lisez le dernier événement de cette paire dans la liste complète (`getCollisionContacts()`). Chaque contact de cette liste porte `entityA` et `entityB` : une paire y est faite des deux entités et des deux ids de collider.

### Zones de déclenchement

Chaque poignée de collider d'un acteur dit qui le touche. Dans `onEnter(fn)`, `other` est l'entité qui est entrée. `onExit(fn)` s'exécute quand une entité ne touche plus le collider, même si elle meurt. `touching` compte les autres qui touchent le collider maintenant. Une tilemap compte dans `touching`, mais n'appelle aucun `onEnter`.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useBoxCollider } from "@gwenjs/physics2d";

export const Door = defineActor(definePrefab([]), () => {
  const zone = useBoxCollider({ w: 64, h: 96, sensor: true });
  zone.onEnter((other) => console.log("open for", other));
  zone.onExit(() => {
    if (zone.touching === 0) console.log("close");
  });
});
```

## Groupes de collision

`defineCollisions` crée une table de groupes. Chaque clé est un groupe, et sa liste nomme les groupes qu'il touche. Tous les colliders 2D prennent un `group` : les cinq composables, `addBoxCollider`, `addBallCollider` et les chunks de tilemap.

```ts
import { defineCollisions } from '@gwenjs/physics2d'

export const Groups = defineCollisions({ player: ['ground'], enemy: ['ground'], ground: [] })

// Dans un acteur
useBoxCollider({ w: 1, h: 2, group: Groups.player })
```

`setGroup(group)`, sur le handle d'un composable de collider, change ce qu'il touche, à tout moment. Il remplace son `group`.
Un contact qui n'a plus de lien se termine au pas suivant. Le groupe reste après `enabled`, `disable()`, `enable()` et une réutilisation du pool ; après `remove()`, l'appel ne fait rien.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { defineCollisions, onContact, useBoxCollider } from "@gwenjs/physics2d";

const Groups = defineCollisions({ hero: ["ground", "enemy"], ghost: ["ground"], enemy: [], ground: [] });

export const HeroActor = defineActor(definePrefab([]), () => {
  const hero = useBoxCollider({ w: 1, h: 2, group: Groups.hero });
  onContact((other, contact) => {
    if (contact.otherGroup === Groups.enemy) console.log("hit an enemy", other);
  });
  return { vanish: () => hero.setGroup(Groups.ghost) };
});
```

Une tilemap prend un groupe pour ses chunks, chargés ou corrigés :

```ts
physics.loadTilemapPhysicsChunk(chunk, 0, 0, { group: Groups.ground })
createTilemapChunkOrchestrator(physics, { source, group: Groups.ground })
```

Le `group` d'un collider de chunk l'emporte sur celui du chunk. Un chunk de même checksum n'est pas rechargé : déchargez-le d'abord pour changer son groupe. Un chunk sauvé en JSON ne garde aucun groupe. `loadStaticGeometryChunk` n'en prend pas : utilisez `loadTilemapPhysicsChunk`.

- Un seul côté du lien suffit : `ground` ne liste rien et retient quand même `player`.
- Un groupe ne se touche lui-même que s'il se liste.
- Deux groupes sans lien se traversent, sans événement de contact ni de capteur.
- Un collider sans `group` touche tous les groupes.
- Une table contient 32 groupes au plus.
- Un monde peut utiliser plusieurs tables. Il contient 32 groupes en tout, et le 33e est refusé.

Une requête prend aussi un groupe, dans `groups`, seul ou dans une liste. Elle voit les colliders de ce `group`, quoi qu'ils touchent, et ceux sans `group`, présents dans tous les groupes.

```ts check
import { castRay, defineCollisions } from "@gwenjs/physics2d";
import type { Physics2DAPI } from "@gwenjs/physics2d";

const Groups = defineCollisions({ player: ["ground"], enemy: ["ground"], ground: [] });

// `physics` vient de `usePhysics2D()`
export function enemyAhead(physics: Physics2DAPI, x: number, y: number): boolean {
  const origin = { x, y };
  const hit = castRay(physics, { origin, direction: { x: 1, y: 0 }, groups: [Groups.enemy] });
  return hit.hit;
}
```

### Mélanger les groupes d'un paquet et de votre jeu

Un paquet peut vous donner sa table, et une liste de votre table peut nommer ses groupes. Ici, une caisse du jeu repose sur le sol d'un kit, et le héros et les ennemis du kit la cognent :

```ts check
import { defineCollisions } from "@gwenjs/physics2d";

// `Kit` vient d'un paquet : cette table n'est pas celle du jeu.
const Kit = defineCollisions({ hero: ["ground", "enemy"], enemy: ["ground"], ground: [] });

export const Groups = defineCollisions({ crate: [Kit.hero, Kit.enemy, Kit.ground, "crate"] });
```

`linkGroups(a, b)` lie deux groupes quand le jeu ne possède aucune des deux tables, comme le héros d'un paquet et l'ennemi d'un autre :

```ts check
import { defineCollisions, linkGroups } from "@gwenjs/physics2d";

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

## Joints {#joints}

Un joint lie les corps de deux entités. `useJoint(options)` en crée un, et `type` choisit sa sorte. Chaque sorte prend `bodyA`, `bodyB`, `anchorA` et `anchorB`.

| Type | À quoi il sert | Ses options |
|---|---|---|
| `fixed` | Une soudure : les deux corps bougent comme un seul | aucune |
| `revolute` | Une charnière : une porte, une roue, un pendule | `limits` |
| `prismatic` | Une glissière : un ascenseur, un piston | `axis`, `limits` |
| `distance` | Une corde : les ancres ne s'éloignent jamais de plus que sa longueur | `maxLength` |
| `spring` | Un ressort : il tire vers sa longueur au repos | `restLength`, `stiffness`, `damping` |

Une porte sur une charnière, vue de dessus. `spawnDoor` crée le poteau et la porte. Dans une app GWEN, `#gwen/actor` est `@gwenjs/core/actor`.

```ts check
// A door seen from above: a post, and a board on a hinge. Nothing falls in this view:
// `physics2d({ gravity: { x: 0, y: 0 } })` in `gwen.config.ts`.
import { defineActor, definePrefab, useActor, useEntityId } from "#gwen/actor";
import {
  defineCollisions,
  useBoxCollider,
  useDynamicBody,
  useJoint,
  useStaticBody,
} from "@gwenjs/physics2d";
import type { EntityId } from "@gwenjs/schema";

// The post and the door overlap at the hinge. No link between their groups: no contact.
const Groups = defineCollisions({ hero: ["post", "door"], post: [], door: [] });

export const PostActor = defineActor(definePrefab([]), () => {
  useStaticBody();
  useBoxCollider({ w: 10, h: 10, group: Groups.post });
});

export const DoorActor = defineActor(definePrefab([]), (props: { post: EntityId }) => {
  useDynamicBody();
  useBoxCollider({ w: 100, h: 10, group: Groups.door });
  const hinge = useJoint({
    type: "revolute",
    bodyA: props.post,
    bodyB: useEntityId(),
    anchorB: { x: -50 }, // The left end of the door, on the centre of the post.
    limits: [0, Math.PI / 2], // Shut at 0, open at a quarter turn, in radians.
  });
  return {
    // A motor: 2 radians per second, with a `maxForce` of 100000.
    open: () => hinge.setMotorVelocity(2, 100_000),
    close: () => hinge.setMotorVelocity(-2, 100_000),
  };
});

/** Call it from `onEnter`. Returns the door. */
export function spawnDoor(x: number, y: number): EntityId {
  const post = useActor(PostActor).spawn({ at: [x, y] });
  return useActor(DoorActor).spawn({ post }, { at: [x + 50, y] });
}
```

`useActor(DoorActor).get()?.open()` lance le moteur. La porte tourne jusqu'à sa limite et y reste.

Les règles :

- Les corps joints se touchent encore : séparez-les avec un `group`.
- Dans la factory d'un acteur, le joint est créé à la fin de la factory, part avec cet acteur, et une réutilisation du pool le recrée. Ailleurs, il est créé une seule fois.
- Il disparaît quand un de ses corps est détruit, relâché ou désactivé. Un appel ne fait alors rien ; un handle créé dans une factory garde le dernier moteur et `setEnabled` pour la vie suivante.
- `maxForce` est un vrai maximum, en unités du monde : le nombre qu'il faut dépend de `pixelsPerMeter`.
- Un moteur agit sur `revolute` et `prismatic` seulement.
- Sur une charnière dont la charge est loin de l'ancre, une vitesse de 0 ne fait que freiner : la charge descend lentement, plus avec un bras long, moins avec un `qualityPreset` élevé.
- Pour la tenir, utilisez `setMotorPosition(target, 10_000, 2_000)` (un bras de 2 m plie d'environ 0,06 rad ; une raideur de 100 ne le tient pas) ou `limits`, qui tiennent exactement.
- Les ancres, l'axe et les longueurs sont en unités du monde, locaux à leur corps. Les limites d'une charnière sont en radians.
- En dev, un remplacement à chaud d'un acteur de corps qui n'a pas déclaré le joint le retire, jusqu'à la prochaine vie de l'acteur qui le déclare.
- Un acteur de pool relâché sans composant de prefab ne dort pas : une réutilisation de l'acteur qui déclare le joint le joint de nouveau.

## Lancers de rayons {#raycasts}

Un rayon (`castRay`, `useRaycast`), une forme en mouvement (`castShape`, `useShapeCast`) et une zone (`useOverlap`) demandent ce qu'il y a autour. `castRay` et `castShape` répondent tout de suite, les composables `use*` redemandent après chaque pas de physique. Options et réponses : [API Physics 2D](/fr/api/physics2d#cast-ray).

Le joueur est-il au sol ? Un rayon descend du centre du corps et dépasse un peu ses pieds :

```ts check
import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useCapsuleCollider, useDynamicBody, usePhysics2D, useRaycast } from "@gwenjs/physics2d";

export const Player = defineActor(definePrefab([]), () => {
  useDynamicBody({ fixedRotation: true });
  useCapsuleCollider({ radius: 8, height: 32 });

  const id = useEntityId();
  const physics = usePhysics2D();
  const pose = { x: 0, y: 0, rotation: 0 };
  const ground = useRaycast({
    origin: () => {
      physics.getPosition(id, pose); // remplit `pose`, et la garde sur `null`
      return pose;
    },
    direction: { x: 0, y: 1 }, // +Y va vers le bas
    maxDist: 18, // la moitié de la hauteur fait 16
    ignore: id,
  });

  onUpdate(() => {
    if (ground.hit) console.log("grounded", ground.distance);
  });
});
```

Un ennemi voit-il le joueur à travers un mur ? Le rayon s'arrête au joueur et ne voit que les murs. L'ennemi et le joueur ont chacun leur groupe, pas `wall` : un collider sans groupe est vu par toute requête de groupe.

```ts check
import { castRay, defineCollisions } from "@gwenjs/physics2d";
import type { Physics2DAPI } from "@gwenjs/physics2d";

type Point = { x: number; y: number };

const Groups = defineCollisions({ wall: [], enemy: ["wall"], player: ["wall"] });

// `physics` vient de `usePhysics2D()`
export function canSee(physics: Physics2DAPI, enemy: Point, player: Point): boolean {
  const direction = { x: player.x - enemy.x, y: player.y - enemy.y };
  const hit = castRay(physics, {
    origin: enemy,
    direction,
    maxDist: Math.hypot(direction.x, direction.y),
    groups: [Groups.wall],
  });
  return !hit.hit;
}
```

La boîte tient-elle 64 unités à droite ? La boîte part de sa place. Le sol qui la porte a son propre groupe, pas `wall` : un collider touché répond à la distance 0.

```ts check
import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import {
  defineCollisions,
  useBoxCollider,
  useDynamicBody,
  usePhysics2D,
  useShapeCast,
} from "@gwenjs/physics2d";

const Groups = defineCollisions({ wall: [], ground: [] });

export const Crate = defineActor(definePrefab([]), () => {
  useDynamicBody({ fixedRotation: true });
  useBoxCollider({ w: 32, h: 32 });

  const id = useEntityId();
  const physics = usePhysics2D();
  const pose = { x: 0, y: 0, rotation: 0 };
  const side = useShapeCast({
    shape: { type: "box", w: 32, h: 32 },
    origin: () => {
      physics.getPosition(id, pose);
      return pose;
    },
    direction: { x: 1, y: 0 },
    maxDist: 64, // la distance libre à vérifier
    groups: [Groups.wall],
    ignore: id,
  });

  onUpdate(() => {
    const fits = !side.hit;
    if (fits) console.log("room on the right");
  });
});
```

Qui est dans l'explosion ?

```ts check
import { onUpdate } from "@gwenjs/core/system";
import { defineCollisions, useOverlap } from "@gwenjs/physics2d";

const Groups = defineCollisions({ enemy: [] });

export function watchBlast(at: { x: number; y: number }): void {
  const blast = useOverlap({
    shape: { type: "sphere", radius: 80 },
    origin: () => at,
    groups: [Groups.enemy],
  });
  onUpdate(() => {
    for (const id of blast.entities) console.log("in the blast", id);
  });
}
```

Ce qui peut surprendre :

- La réponse est celle du dernier pas de physique.
- Les vecteurs `normal` et `point` et le tableau `entities` sont réutilisés. Copiez ce que vous gardez.
- Les capteurs sont touchés comme tout collider. Écartez-les avec `groups`.
- `hit` peut valoir `true` avec `entity` `undefined` : un chunk de tilemap, ou un corps ajouté depuis le dernier pas.
- `solid`, pour les rayons, vaut `true` par défaut : un rayon qui part de l'intérieur d'une forme la touche à distance 0. Avec `false` : il touche la face opposée.
- `distance` est en unités monde.
- Un overlap liste au plus 16 entités.

## En pratique

### Personnage de plateforme

Un personnage qui marche et saute avec `useCharacterController`, comme dans [Contrôleur de personnage](/fr/physics/character-controller#en-2d). `+Y` est vers le bas : un saut est une vitesse négative.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useBoxCollider, useCharacterController } from "@gwenjs/physics2d";

// Votre entrée : `walk.value` vaut -1, 0 ou 1.
declare const walk: { readonly value: number };
declare const jump: { readonly isJustTriggered: boolean };

export const PlayerActor = defineActor(definePrefab([]), () => {
  const hero = useCharacterController();
  useBoxCollider({ w: 50, h: 50 });
  const velocity = { x: 0, y: 0 };

  onUpdate((dt) => {
    velocity.x = walk.value * 400;
    velocity.y = hero.grounded ? (jump.isJustTriggered ? -600 : 0) : velocity.y + 1500 * dt;
    hero.move(velocity, dt);
  });
});
```

## Sous le capot

### Options du corps

**Options du corps dynamique :**
- `mass?: number` — Masse du corps en kg. Sans elle, la densité des formes décide
- `gravityScale?: number` — Multiplicateur de gravité (défaut: 1)
- `linearDamping?: number` — Amortissement de la vélocité linéaire (défaut: 0)
- `angularDamping?: number` — Amortissement de la vélocité angulaire (défaut: 0)
- `fixedRotation?: boolean` — Verrouiller la rotation (défaut: false)

**Options du corps cinématique :**
- `initialPosition?` — Position de départ. Elle l'emporte sur la pose du transform
- `initialRotation?` — Angle de départ
- `fixedRotation?` — Verrouiller la rotation

**Options du corps statique :** Le corps n'a pas de forme à lui.

### Application des forces

Pour les corps dynamiques, utilisez le handle retourné par `useDynamicBody` :

```ts
const body = useDynamicBody()

// Définir la vélocité directement (unités monde par seconde)
body.setVelocity(10, 0)

// Appliquer une force continue (N) — s'accumule sur les appels, appliquée chaque frame × dt
// Utilisation : fusées, vent, gravité personnalisée, toute poussée soutenue
body.applyForce(0, 500)

// Appliquer une impulsion instantanée (N·s) — ponctuelle, immédiate
// Utilisation : sauts, explosions, reculs
body.applyImpulse(0, -500)
```

### Activation et désactivation des corps

Basculez la physique on/off au moment de l'exécution :

```ts
const body = useDynamicBody()

onUpdate(() => {
  if (someCondition) {
    body.disable()  // Supprime de la simulation physique
  } else {
    body.enable()   // Réenregistre avec la physique
  }
})
```

## Résumé de l'API

### Composables

| Fonction | Retours | Objectif |
|---|---|---|
| `useStaticBody(opts?)` | `StaticBodyHandle` | Enregistre un corps physique statique (immobile). |
| `useDynamicBody(opts?)` | `DynamicBodyHandle` | Enregistre un corps physique entièrement simulé. |
| `useKinematicBody(opts?)` | `KinematicBodyHandle` | Enregistre un corps physique cinématique (piloté manuellement). |
| `useBoxCollider(opts)` | `BoxColliderHandle` | Ajoute une boîte au corps de l'acteur. |
| `useCapsuleCollider(opts)` | `CapsuleColliderHandle` | Ajoute une capsule au corps de l'acteur. |
| `useSphereCollider(opts)` | `SphereColliderHandle` | Ajoute un cercle au corps de l'acteur. |
| `usePolygonCollider(opts)` | `PolygonColliderHandle` | Ajoute un polygone convexe au corps de l'acteur. |
| `usePolylineCollider(opts)` | `PolylineColliderHandle` | Ajoute une polyligne au corps de l'acteur. |
| `useJoint(opts)` | `UseJointHandle` | Joint deux corps. Voir [Joints](#joints). |
| `useGravity(opts?)` | `UseGravityHandle` | Donne au monde la gravité d'une scène. |
| `castRay(physics, opts, out?)` | `RaycastResult` | Lance un rayon tout de suite. |
| `castShape(physics, opts, out?)` | `RaycastResult` | Déplace une forme tout de suite. |
| `useRaycast(opts)` | `UseRaycastHandle` | Lance un rayon après chaque pas de physique. |
| `useShapeCast(opts)` | `UseShapeCastHandle` | Déplace une forme après chaque pas de physique. |
| `useOverlap(opts)` | `UseOverlapHandle` | Liste les entités dans une forme après chaque pas de physique. |

### Gestionnaires d'événements

| Fonction | Signature du callback | Objectif |
|---|---|---|
| `onContact(callback)` | `(other: EntityId, contact: Contact2D) => void` | Dans un acteur, quand un contact solide de l'acteur commence. |

### Méthodes du handle de corps {#body-handle-methods}

**DynamicBodyHandle :**
- `get velocity(): { x: number, y: number }` — Vélocité linéaire actuelle.
- `setVelocity(vx: number, vy: number): void` — Définir la vélocité directement.
- `applyImpulse(ix: number, iy: number): void` — Appliquer une impulsion instantanée.
- `applyForce(fx: number, fy: number): void` — Accumule une force continue (appliquée comme impulsion chaque frame, × dt). Pour les poussées soutenues. Ne fait rien sur un corps désactivé, et une frame dont le `dt` n'est pas fini ou n'est pas au-dessus de zéro perd la force.
- `enable(): void` — Réactiver le corps s'il est désactivé.
- `disable(): void` — Supprimer le corps de la simulation.
- `get active(): boolean` — Si le corps est actuellement dans la simulation.
- `get bodyId(): number` — Identifiant unique du corps.
- `teleport(x: number, y: number): void` — Déplacer le corps à une position monde tout de suite. La rotation et la vitesse sont conservées.

**KinematicBodyHandle :** Similaire à `DynamicBodyHandle`, mais sans les méthodes d'impulsion/force, et avec :
- `moveTo(x: number, y: number, angle?: number): void` — Viser le corps pour le pas suivant. L'angle est en radians, 0 par défaut. Avec `fixedRotation`, l'angle vaut toujours 0.
- `teleport(x: number, y: number): void` — Déplacer le corps tout de suite. Elle ne fixe pas l'angle.

**StaticBodyHandle :**
- `teleport(x: number, y: number): void` — Déplacer le corps à une position monde tout de suite.
- `enable(): void`, `disable(): void`, `get active(): boolean`, `get bodyId(): number`.

### Types

- `CollisionContact` — `{ entityA: bigint, entityB: bigint, aColliderId?: number, bColliderId?: number, started: boolean }`
- `BoxColliderHandle` — `{ colliderId: number, isSensor: boolean, enabled: boolean, setMaterial(), setGroup(), remove() }`
- `CapsuleColliderHandle` — `{ colliderId: number, isSensor: boolean, enabled: boolean, setMaterial(), setGroup(), remove() }`
- `SphereColliderHandle` — `{ colliderId: number, isSensor: boolean, enabled: boolean, setMaterial(), setGroup(), remove() }`

## Helpers Physics

Fonctions helper tree-shakables pour les opérations physiques courantes. N'importez que ce dont vous avez besoin.

> Tous les helpers requièrent une instance `physics: Physics2DAPI` comme premier argument. Obtenez-la avec `usePhysics2D()` depuis `@gwenjs/physics2d`. La clé de service est `physics2d`.

### Mouvement

```typescript
import { moveKinematicByVelocity, applyDirectionalImpulse } from '@gwenjs/physics2d/helpers/movement'

// Déplacer un corps cinématique par vecteur de vélocité mis à l'échelle par dt
moveKinematicByVelocity(physics, entityId, { x: vx, y: vy }, dt)

// Appliquer une impulsion dans une direction (pour les projectiles, les explosions)
applyDirectionalImpulse(physics, entityId, { x: 0, y: 1 }, force)
```

### Requêtes

```typescript
import { getBodySnapshot, getSpeed, isSensorActive } from '@gwenjs/physics2d/helpers/queries'

// Obtenir un snapshot de l'état physique d'un corps
const snap = getBodySnapshot(physics, entityId)
// snap: PhysicsEntitySnapshot { entityId, position, velocity }

// Obtenir la vitesse scalaire (magnitude de la vélocité)
const speed = getSpeed(physics, entityId)  // number

// Vérifier si un capteur est actuellement actif pour une entité
const active = isSensorActive(physics, entityId, sensorId)  // boolean
```

### Orchestration de chunks de tilemap

```typescript
import { createTilemapChunkOrchestrator } from '@gwenjs/physics2d/helpers/orchestration'

const orchestrator = createTilemapChunkOrchestrator(physics, {
  source: tilemapInput,
})
// TilemapChunkOrchestrator — charger/décharger les colliders statiques par chunk visible
// Méthodes : syncVisibleChunks(chunks), patchChunk(cx, cy, source), dispose()
```

Créez un orchestrateur par tilemap. Deux orchestrateurs ne se touchent pas, même avec la même source : chacun marque les clés qu'il donne au service (`"0:0@1"`), donc `unloadTilemapPhysicsChunk("0:0")` ne décharge pas ses chunks. `dispose()` est obligatoire : un nouvel orchestrateur ne reprend pas les chunks d'un orchestrateur abandonné, et ils restent dans le monde.

Un corps dynamique passe la jointure de deux boîtes de chunk sans buter, dans un même chunk ou entre deux : un côté de boîte couvert par une autre boîte de chunk ne le retient pas. Un voisin qui ne porterait pas le corps ne couvre rien : one-way, capteur, désactivé, ou d'un groupe que le corps ne touche pas. Un sol plat dans un chunk est une seule boîte. Une limite : deux corps ordinaires côte à côte peuvent encore arrêter un corps qui glisse. Un corps placé profondément dans le sol n'est pas toujours repoussé dehors et peut tomber hors de la carte : posez les corps sur la surface.
