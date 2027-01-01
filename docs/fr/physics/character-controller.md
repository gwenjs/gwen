---
title: Contrôleur de personnage
description: Un personnage 2D ou 3D qui franchit pentes et marches avec useCharacterController.
---

# Contrôleur de personnage

**Paquets :** `@gwenjs/physics3d` et `@gwenjs/physics2d`.

`useCharacterController(opts?: CharacterControllerOpts): UseCharacterControllerHandle`

C'est le corps de l'acteur : un corps cinématique que `move()` pilote et que `teleport` place. Appelez-le dans `defineActor()`, avec un collider avant ou après. Avec `useKinematicBody()` ou un autre composable de corps dans le même acteur, il lève `PHYSICS3D:BODY_ALREADY_EXISTS` (`PHYSICS2D:` en 2D).

## En 3D

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useCapsuleCollider, useCharacterController } from "@gwenjs/physics3d";

declare const jump: { readonly isJustTriggered: boolean };

const Position = defineComponent({
  name: "DocsHeroPosition",
  schema: { x: Types.f32, y: Types.f32, z: Types.f32 },
  defaults: { x: 0, y: 0, z: 0 },
});

export const HeroActor = defineActor(definePrefab([{ def: Position, defaults: { x: 0, y: 0, z: 0 } }]), () => {
  const hero = useCharacterController({ slopeLimit: 45, stepHeight: 0.4, snapToGround: 0.2 });
  useCapsuleCollider({ radius: 0.3, height: 1 });
  const velocity = { x: 3, y: 0, z: 0 };

  onUpdate((dt) => {
    velocity.y = hero.grounded ? (jump.isJustTriggered ? 6 : 0) : velocity.y - 20 * dt;
    hero.move(velocity, dt);
  });
});
```

`move(velocity, dt)` déplace le corps de `velocity * dt`, arrêté et dévié par ce qu'il touche. Le corps y est après le pas physique suivant. La gravité et le saut sont à votre charge. Appelez-le une fois par frame.

### Le collider du héros

Le premier collider solide et actif compte, à son décalage et avec sa rotation. Un capteur et un collider désactivé ne comptent pas. Sans aucun qui compte, `move()` laisse le héros où il est et `grounded` vaut `false`.

L'origine de l'acteur reste là où vous la mettez. Pour une origine aux pieds, montez le collider de la moitié de sa hauteur. Cette capsule fait 1.6 m, montez-la donc de 0.8 m. Le héros repose alors avec son origine à un `skinWidth` au-dessus du sol.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useCapsuleCollider, useCharacterController } from "@gwenjs/physics3d";

export const FeetHeroActor = defineActor(definePrefab([]), () => {
  const hero = useCharacterController();
  useCapsuleCollider({ radius: 0.3, height: 1, offsetY: 0.8 });
  const velocity = { x: 3, y: -5, z: 0 };

  onUpdate((dt) => hero.move(velocity, dt));
});
```

## Options

Ce sont les options 3D. Toutes sont facultatives. Les longueurs sont en mètres.

- `stepHeight` (0.35) : la plus haute marche franchie. `0` n'en franchit aucune.
- `slopeLimit` (45) : le sol le plus raide sur lequel il marche, en degrés.
- `skinWidth` (0.02) : l'écart gardé avec ce qu'il touche.
- `snapToGround` (0.2) : jusqu'où il reste collé au sol vers le bas, pour ne pas décoller en descendant une pente. `0` le désactive. Avec `snapToGround: 0`, un héros sur un ascenseur 3D qui descend reste au sol et porté, et garde l'écart de la première frame.
- `slideOnSteepSlopes` (true) : glisser le long d'une pente raide au lieu de s'y arrêter.
- `applyImpulsesToDynamic` (true) : pousser les corps dynamiques rencontrés.

## Au sol

- `grounded` : `true` sur un sol pas plus raide que `slopeLimit`. Jamais `true` après un déplacement qui monte.
- `groundNormal` : la normale de ce sol, sinon `null`.
- `groundEntity` : l'entité de ce sol, sinon `null`. Un collider sans entité donne `null`.

Les trois décrivent la fin du dernier `move()`. Ils valent `false` et `null` avant le premier, puis de nouveau après un `teleport`, une désactivation, un retour au pool ou un remplacement à chaud. Tant que l'acteur n'a pas de corps actif, `move()` ne fait rien. Un `move()` avec un `dt` de 0, comme pendant une pause, ne fait rien : le déplacement en attente reste, les trois gardent leur valeur et `onMeet` ne signale rien. Après le démontage du plugin, il lève `PHYSICS3D:NOT_INITIALIZED` ou `PHYSICS2D:NOT_INITIALIZED`. En 3D, un monde contient 32 contrôleurs de personnage. L'apparition du 33e lève `PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED`.

## Téléporter

`hero.teleport(x, y, z)` en 3D, `hero.teleport(x, y)` en 2D, place le héros aussitôt, même à travers un mur. Les nombres sont en unités du monde, avec un parent aussi. L'angle est conservé.

`grounded` vaut `false`, `groundNormal` et `groundEntity` valent `null` jusqu'au `move()` suivant, qui part du nouvel endroit. Un `teleport` après un `move()` de la même frame l'emporte. L'image ne glisse pas : elle montre le nouvel endroit dès le pas physique suivant.

Un nombre non fini, ou au-delà de ±1e7, lève `PHYSICS2D:INVALID_POSITION` ou `PHYSICS3D:INVALID_QUERY`, et le héros reste en place. Un héros désactivé ou rendu au pool ne fait rien. Après la destruction de l'acteur, la 2D ne fait rien et la 3D lève `PHYSICS3D:STALE_ENTITY`. Après l'arrêt du moteur, un héros encore vivant lève `CORE:ENGINE_DISPOSED`.

En 3D, le nœud de `useTransform3D()` et ses enfants y sont aussitôt. Sous un parent d'échelle 0, le nœud garde sa pose locale.

## Tourner le héros

En 3D seulement, `hero.face(x, z)` tourne un héros 3D autour de Y, pour que son avant, +Z, regarde vers `(x, z)`. C'est une direction du monde de n'importe quelle longueur, avec un parent aussi. Le tangage et le roulis passent à 0. La rotation n'est pas progressive.

Son nœud et ses colliders sont tournés après le pas physique suivant, et le restent. `face` et `move` marchent dans n'importe quel ordre dans une frame. `(0, 0)` garde la dernière direction.

Une rotation qui ne passe pas attend, à côté d'un mur par exemple : le héros garde son angle tant que son collider tourné chevauche un solide statique ou cinématique qu'il ne chevauche pas déjà. Les capteurs, les corps dynamiques et les groupes exclus ne retiennent aucune rotation. Une rotation ne déplace jamais le héros.

Seul le collider que `move()` balaie est vérifié. Une partie séparée du corps, avec un vide entre les deux, peut se retrouver derrière un mur mince : rien ne se chevauche en chemin.

Un `teleport`, un retour au pool et un acteur endormi abandonnent une rotation en attente. Un héros désactivé ou rendu au pool ne fait rien. Un nombre non fini lève `PHYSICS3D:INVALID_QUERY`, et rien ne change.

## Pentes, marches, plateformes, poussée en 3D

- Une pente jusqu'à `slopeLimit` se monte et se descend. Une pente plus raide arrête le personnage, et `grounded` y vaut `false`. Une marche jusqu'à `stepHeight` est franchie, sauf si c'est un corps dynamique : celui-là est poussé.
- Créez une plateforme mobile avec `useKinematicBody()` et pilotez-la avec `setVelocity`. Un personnage debout dessus se déplace avec elle.
- Un corps cinématique qui s'éloigne du héros, ou qui glisse le long de sa propre face, ne l'entraîne pas, sauf si un autre, tout près, vient sur lui. Une plateforme sous ses pieds le porte toujours.
- Un corps cinématique qui vient sur le côté du héros, une porte par exemple, le pousse, qu'il soit immobile ou en marche. Un mur statique arrête la poussée.
- Le personnage pousse les corps dynamiques qu'il rencontre. `applyImpulsesToDynamic: false` le désactive.
- Un héros rendu au pool garde son contrôleur, l'un des 32.

Une capsule, une boule ou un composé des deux franchit une marche selon une seule règle, de 30 à 480 Hz :

- Un saut doit passer le rebord : un héros en l'air n'est pas hissé sur un rebord qu'il touche. Seul un héros posé, avec `vy <= 0`, monte. Un héros tient sur une arête qui est sous son bas arrondi à moins de `slopeLimit` : avec un rayon de 0.3 et les options par défaut, un saut peut encore finir sur le rebord quand les pieds sont à 0.07 m au plus sous son haut.
- La hauteur d'une marche se compte depuis le sol qui porte le héros, pas depuis le sol en dessous. Chaque marche d'un escalier compte donc seule, sans profondeur minimale : des capsules ont monté des escaliers de 0.15 à 0.6 m de profondeur de marche dans la totalité de 43 200 essais.
- Il faut de la place pour le héros en haut de la marche. Sinon, la marche est un mur.
- Un rebord devant un mur doit être assez profond pour s'y tenir : `(radius + skinWidth) * (1 - sin(slopeLimit))`, soit 0.094 m avec un rayon de 0.3 et les options par défaut. Sur un rebord moins profond, le héros reste en bas.
- Le héros monte sur plusieurs frames, le temps que son bas arrondi passe l'arête. Une marche plus haute que `radius + skinWidth` gagne le reste de sa hauteur en une frame.

En descendant d'une marche, un héros peut descendre jusqu'à 282 mm en une frame à 30 Hz (273 mm avant cette règle), avec une vitesse verticale de -3 et `snapToGround: 0.2`. Une plateforme qui vient sur le héros à 30 Hz peut entrer en lui jusqu'à 12.6 mm.

Une porte ne pousse pas un héros immobile à travers un mur statique, même mince : une poussée ne fait jamais traverser un solide statique au centre de son collider, sauf pour sortir de celui qui le contient. Un maillage de triangles ne le contient que s'il se ferme autour de lui avec toutes ses faces tournées vers l'extérieur : une pièce faite ainsi contient le héros qui s'y trouve, ses murs n'arrêtent donc pas la poussée. Dans un mur en maillage à qui il manque une face, aux faces tournées vers l'intérieur ou traversé par une autre face du même maillage, un héros immobile qui y part y reste. Sur 3240 essais, aucun ne finit derrière le mur, pour une capsule comme pour une boîte, avec une vitesse verticale nulle au sol comme avec la gravité ajoutée à chaque frame, sur un sol statique comme sur un sol cinématique immobile (mur de 0.1 ou 0.2 m d'épaisseur, de 0 à 0.3 m derrière le héros, portes de 0.25 à 8 m/s, à 30, 60 et 120 Hz). Aucun non plus sur 5760 essais entre deux portes qui viennent en même temps dans un coin de murs fins. Quand la poussée traverserait un solide statique, le héros reste sur place, dans la porte et le mur, jusqu'à ce que la porte s'ouvre : avec une vitesse verticale nulle sur un sol statique, 1 essai sur 3240 d'une capsule ou d'une boîte, jusqu'à 0.21 m dans le mur, et 452 de ceux d'une boule, jusqu'à 0.3 m ; dans le coin, 771 essais sur 5760 d'une capsule, jusqu'à 0.3 m. Avec la gravité ajoutée à chaque frame, aucun des 3240 essais d'une capsule, d'une boule ou d'une boîte sur un sol statique ne finit dans le mur, mais 1 de ceux d'une capsule sur un sol cinématique immobile, jusqu'à 0.21 m, jusqu'à l'ouverture de la porte. Un mur cinématique ne retient pas ainsi le héros. Un héros qui marche le long de la porte n'a fini derrière un mur mince dans aucun des 12 960 essais d'une capsule.

Une porte peut aussi rester enfoncée dans le héros pendant qu'elle le pousse, sans le traverser : d'environ 0.13 m à 4 m/s et 0.27 m à 8 m/s pour un héros immobile sur un sol immobile (options par défaut, 30 Hz), moins avec une porte plus lente, et elle peut aussi entrer dans un héros en marche.

Avec l'une ou l'autre valeur de `slideOnSteepSlopes`, un héros qu'une porte écrase contre un mur ou une caisse peut grimper dessus.

Un ascenseur 3D qui descend sur un héros le traverse : le héros s'enfonce dans le sol, puis finit sur l'ascenseur. Pour arrêter l'ascenseur, mettez un capteur dessous et arrêtez-le quand le capteur signale le héros. Le capteur signale aussi le sol : triez par entité ou utilisez un groupe.

Un sol en boîte porte un héros fait d'une ou de plusieurs boîtes de 1 à 500 m de demi-taille, avec ou sans `stepHeight` et `snapToGround`. Une capsule, une boule et un composé des deux ne s'y enfoncent pas non plus : aucun sur 11 520 essais sur des sols plats de 5 à 1500 m, et aucun sur 3600 essais d'une capsule ou d'une boule sur des sols de 10 à 200 m, plats ou inclinés de 5 à 44 degrés.

Sur un sol composé, en maillage convexe ou en carte de hauteurs, une boîte peut s'enfoncer ou passer à travers, à partir de 5 m de demi-taille. Un héros en enveloppe convexe peut aussi passer à travers un grand sol en boîte (vu à partir de 50 m). Sur un sol en triangles, une boîte peut reposer trop bas : quelques millimètres, rarement 0.08 m (vu à partir de 50 m). Une capsule, une boule et un composé des deux sont lancés contre chaque triangle d'un maillage et d'une carte de hauteurs par une géométrie exacte : ils ne s'y enfoncent pas, et un grand triangle n'arrête pas le moteur. Sur des maillages plats et inclinés et des cartes de hauteurs plates de 50 et 500 m de demi-taille, inclinés de 44 degrés au plus, en triangles de 1 à 1000 m, aucun des 10 560 trajets et chutes ne finit à plus de 0.1 mm sous la hauteur de repos, ni aucun des 480 trajets sur des cartes de hauteurs en relief. Avec une demi-taille de 1500 m, inclinée de 40 degrés, sur deux triangles, une capsule ou un composé qui monte peut être freiné : 86 trajets de 2 s sur 240 font moins de la moitié du chemin demandé, aucun en triangles de 10 m. Sur un sol composé ou en maillage convexe de 10 à 200 m, plat ou incliné de 44 degrés au plus, une capsule et une boule ne s'enfoncent pas non plus. Non essayés : un héros en boîte sur un sol incliné de plus de 5 degrés, et un héros en enveloppe convexe sur un autre sol qu'une boîte.

## En 2D

En 2D, `+Y` va vers le bas avec la gravité par défaut. Les signes de la boucle s'inversent quand `gravity.y < 0`.

```ts check
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useBoxCollider, useCharacterController } from "@gwenjs/physics2d";

declare const jump: { readonly isJustTriggered: boolean };

export const HeroActor = defineActor(definePrefab([]), () => {
  const hero = useCharacterController({ slopeLimit: 45, stepHeight: 8, snapToGround: 4 });
  useBoxCollider({ w: 16, h: 32 });
  const velocity = { x: 120, y: 0 };

  onUpdate((dt) => {
    velocity.y = hero.grounded ? (jump.isJustTriggered ? -300 : 0) : velocity.y + 900 * dt;
    hero.move(velocity, dt);
  });
});
```

Options, en degrés et en unités du monde : `slopeLimit` (45), `stepHeight` (0.35 fois `pixelsPerMeter`) et `snapToGround` (0.2 fois `pixelsPerMeter`). Il n'y a ni `skinWidth`, ni `slideOnSteepSlopes`, ni poussée des corps dynamiques. Une pente jusqu'à `slopeLimit` se parcourt, une marche jusqu'à `stepHeight` est franchie. Un nombre refusé lève `PHYSICS2D:INVALID_QUERY`, un corps sans collider solide `PHYSICS2D:COLLIDER_NOT_FOUND`.

Une plateforme se crée comme en 3D, avec `useKinematicBody()` et `setVelocity`, et elle porte le héros debout dessus. Une plateforme à sens unique (`oneWay: true` sur son collider) laisse le héros la traverser en montant puis se poser dessus.

Un corps cinématique qui arrive sur le héros le pousse pendant son `move()` : par le côté avec gravité, de tous les côtés sans. Un mur statique arrête la poussée, et un groupe de collision la coupe. Un corps déplacé par `move()` ne pousse jamais, ennemi compris.

Limites connues :

- Un héros qui démarre dans un mur n'en est pas repoussé.
- Sous 0.002 de sa hauteur par frame, une capsule peut rester collée à une marche.
- Sur une même polyline à sens unique dont un plafond revient au-dessus du sol, un héros qui touche le plafond de la tête perd le sol : utilisez deux polylines.
- Un héros fait de plusieurs colliders peut finir derrière un mur mince (0.1 ou 0.2 m) contre lequel un corps le pousse. Sur 96 000 parties au hasard : 46 avec une boîte et deux boules dessous, 1 avec une seule capsule, aucune avec une seule boîte.

## Rencontrer d'autres corps

`hero.onMeet((other, contact) => {})` signale au héros qui il rencontre, en 2D et en 3D.

```ts check
import type { EntityId } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useBoxCollider, useCharacterController } from "@gwenjs/physics2d";

declare const enemies: ReadonlySet<EntityId>;
declare function stomp(enemy: EntityId): void;
declare function die(): void;

export const MeetingHeroActor = defineActor(definePrefab([]), () => {
  const hero = useCharacterController();
  useBoxCollider({ w: 16, h: 32 });
  const velocity = { x: 120, y: 0 };

  hero.onMeet((other, contact) => {
    if (!enemies.has(other)) return;
    if (contact.normalY < -0.7) stomp(other); // +Y down: the hero is on top
    else die();
  });

  onUpdate((dt) => {
    velocity.y = hero.grounded ? 0 : velocity.y + 900 * dt;
    hero.move(velocity, dt);
  });
});
```

- Tout corps solide est signalé : dynamique, cinématique et statique. Le sol est signalé aussi ; un chunk de tilemap ne l'est pas. Triez donc d'abord : `if (!enemies.has(other)) return;`. Un groupe que la table ne lie pas au héros ne donne rien.
- `move()` appelle le callback, à sa fin, une fois par entité, puis de nouveau après que les deux se sont séparés. Un héros immobile appelle `move()` avec une vitesse nulle, sinon rien ne lui est signalé. Un `move()` fait dans un callback n'oublie personne : un rebond entre deux murs signale chacun une seule fois.
- Dans un même `move()`, ce qui touche le héros à son départ vient d'abord, par slot d'entité, puis ce que le déplacement heurte. Au plus 16 sont listées à chaque `move()`, le sol toujours.
- `contact` est un nouvel objet à chaque rencontre : vous pouvez le garder. Il a les champs de [`onContact`](/fr/api/physics-core), et sa normale pointe vers le héros. Les signes s'inversent quand `gravity.y < 0`.
- En 3D, +Y est vers le haut : `contact.normalY > 0.7` dit que le corps est sous le héros, et `contact` a aussi un `normalZ`.
- Dans le callback, un `despawn`, `disable`, `physics.removeBody` ou `teleport` du héros arrête les autres rencontres de ce `move()`. `release()` sans pool est un `despawn`. Un retour au pool prend effet à la fin de la frame : ce `move()` continue.
- Avec un héros en pool, `die()` peut tourner deux fois dans une frame : un compteur de vies a besoin d'une garde, `if (dead) return;`. Remettez `dead` à `false` dans `onReset`, pour la vie suivante.
- Une entité détruite ou retirée dans un callback n'est plus signalée ensuite. Une entité rendue au pool est encore là jusqu'à la fin de la frame : elle est encore signalée.
- Un callback reste pour toute la vie de l'acteur, réutilisations du pool comprises, et ne se retire pas. `onContact` ne change pas.

Les colliders solides d'un héros, d'un corps cinématique et d'un corps statique ne se disent rien : ni par `onContact`, ni par `onEnter`, ni dans `touching`. Le héros connaît les deux autres par `onMeet`. C'est pareil en 2D et en 3D.

Un bloc cinématique qui arrive sur un héros immobile le pousse en 2D comme en 3D, quand le héros appelle `move()` avec une vitesse nulle à chaque frame. Sans appel à `move()`, il n'est pas poussé.

## Héros et ennemis

Un héros, un ennemi qui marche et une pièce, en 2D. Donnez `group: Groups.ground` au sol et aux plateformes.

En 3D, le callback est le même : `contact.normalY > 0.7` veut dire que le héros est dessus, et `hero.teleport(x, y, z)` le replace.

```ts check
import { defineActor, useActorLookup, useSelf } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import {
  defineCollisions,
  useBoxCollider,
  useCharacterController,
  useKinematicBody,
} from "@gwenjs/physics2d";

declare const jump: { readonly isJustTriggered: boolean };

export const Groups = defineCollisions({ hero: ["ground", "enemy", "coin"], enemy: ["ground"], ground: [], coin: [] });

export const EnemyActor = defineActor(() => {
  const self = useSelf();
  const body = useKinematicBody();
  useBoxCollider({ w: 16, h: 16, group: Groups.enemy });
  onUpdate(() => body.setVelocity(-60, 0));
  return { squash: () => self.release() };
});

export const CoinActor = defineActor(() => {
  const self = useSelf();
  useBoxCollider({ w: 16, h: 16, sensor: true, group: Groups.coin }).onEnter(() => self.release());
});

export const HeroActor = defineActor(() => {
  const enemies = useActorLookup(EnemyActor);
  const hero = useCharacterController();
  useBoxCollider({ w: 16, h: 32, group: Groups.hero });
  const velocity = { x: 120, y: 0 };

  hero.onMeet((other, contact) => {
    const enemy = enemies.get(other);
    if (!enemy) return;
    if (contact.normalY < -0.7) enemy.squash(); // +Y down: the hero is on top
    else {
      hero.teleport(0, 0);
      velocity.y = 0;
    }
  });

  onUpdate((dt) => {
    velocity.y = hero.grounded ? (jump.isJustTriggered ? -300 : 0) : velocity.y + 900 * dt;
    hero.move(velocity, dt);
  });
});
```

- Un ennemi : `onMeet` le signale, et `contact.normalY` dit de quel côté. Sous -0.7, le héros est dessus.
- Une plateforme : `onMeet` la signale aussi. Laissez-la : elle porte le héros, il n'y a rien à écrire.
- Un capteur : `onMeet` n'en dit rien. Utilisez `onEnter`, sur le capteur ou sur le collider du héros. Il signale tous les corps : triez ou utilisez des groupes.

Un héros ne reçoit aucun `onContact` d'un ennemi cinématique ni du sol : `onMeet` est l'événement pour cela.

La garde du pool, l'ordre et le héros immobile sont dans [Rencontrer d'autres corps](#rencontrer-d-autres-corps). Un ennemi créé avec `definePrefab` et gardé dans un pool a besoin d'un composant dans son prefab, sinon son corps reste après un retour au pool ([`CORE:ACTOR_POOL_NO_COMPONENT`](/fr/api/errors#core-actor-pool-no-component)).

## Ce qu'il ne fait pas

Ni gravité, ni saut, ni entrées : la vitesse est la vôtre. En 2D, il ne fait pas tourner l'acteur. En 3D, il n'a pas de plateformes à sens unique.
