/** The guide of the 2D and 3D character controllers, EN and FR, and what points to it. */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { extractFences } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const PAGES = [
  "docs/physics/character-controller.md",
  "docs/fr/physics/character-controller.md",
] as const;
const SIGNATURE =
  "useCharacterController(opts?: CharacterControllerOpts): UseCharacterControllerHandle";
const API_PAGES = ["api/physics2d", "api/physics3d", "fr/api/physics2d", "fr/api/physics3d"];
/** The game loop of the 2D guide: it holds with the default gravity, +Y down. */
const LOOP_2D =
  "velocity.y = hero.grounded ? (jump.isJustTriggered ? -300 : 0) : velocity.y + 900 * dt;";

function fencesOf(file: string) {
  expect(existsSync(at(file)), file).toBe(true);
  return extractFences(readFileSync(at(file), "utf8"), file).filter(
    (fence) => fence.language === "ts",
  );
}

/** What the 2D section of each guide says: the platforms, the options and the limits. */
const SAID_2D = [
  [
    PAGES[0],
    "## In 2D",
    [
      "A platform is made as in 3D, with `useKinematicBody()` and `setVelocity`, and it carries the hero that stands on it.",
      "A one-way platform (`oneWay: true` on its collider) lets the hero go up through it and stand on top.",
      "a head that touches the roof loses the floor: use two polylines.",
      "`slopeLimit` (45)",
      "`stepHeight` (0.35 times `pixelsPerMeter`)",
      "`snapToGround` (0.2 times `pixelsPerMeter`)",
      "A hero that starts inside a wall is not pushed out.",
      "Under 0.002 of its height per frame",
    ],
  ],
  [
    PAGES[1],
    "## En 2D",
    [
      "Une plateforme se crée comme en 3D, avec `useKinematicBody()` et `setVelocity`, et elle porte le héros debout dessus.",
      "Une plateforme à sens unique (`oneWay: true` sur son collider) laisse le héros la traverser en montant puis se poser dessus.",
      "un héros qui touche le plafond de la tête perd le sol : utilisez deux polylines.",
      "`slopeLimit` (45)",
      "`stepHeight` (0.35 fois `pixelsPerMeter`)",
      "`snapToGround` (0.2 fois `pixelsPerMeter`)",
      "Un héros qui démarre dans un mur n'en est pas repoussé.",
      "Sous 0.002 de sa hauteur par frame",
    ],
  ],
] as const;
/** What each guide says of `teleport`, and the sentence it made false. */
const SAID_TELEPORT = [
  [
    PAGES[0],
    "## Teleport",
    [
      "`hero.teleport(x, y, z)` in 3D, `hero.teleport(x, y)` in 2D",
      "at once, through a wall too",
      "The angle is kept.",
      "`grounded` is `false`, `groundNormal` and `groundEntity` are `null` until the next `move()`",
      "`PHYSICS2D:INVALID_POSITION`",
      "`PHYSICS3D:INVALID_QUERY`",
      "`PHYSICS3D:STALE_ENTITY`",
      "`CORE:ENGINE_DISPOSED`",
      "The numbers are world units, under a parent too.",
    ],
    "that only `move()` drives",
  ],
  [
    PAGES[1],
    "## Téléporter",
    [
      "`hero.teleport(x, y, z)` en 3D, `hero.teleport(x, y)` en 2D",
      "aussitôt, même à travers un mur",
      "L'angle est conservé.",
      "`grounded` vaut `false`, `groundNormal` et `groundEntity` valent `null` jusqu'au `move()` suivant",
      "`PHYSICS2D:INVALID_POSITION`",
      "`PHYSICS3D:INVALID_QUERY`",
      "`PHYSICS3D:STALE_ENTITY`",
      "`CORE:ENGINE_DISPOSED`",
      "Les nombres sont en unités du monde, avec un parent aussi.",
    ],
    "que seul `move()` pilote",
  ],
] as const;
/** What each guide says of `onMeet`. */
const SAID_MEET = [
  [
    PAGES[0],
    "## Meet other bodies",
    [
      "if (!enemies.has(other)) return;",
      "The ground is told too; a tilemap chunk is not.",
      "A hero that stands still calls `move()` with a velocity of 0",
      "by entity slot, then what the move hits",
      "A `move()` made in a callback forgets nobody",
      "At most 16 are listed",
      "`contact` is a new object at each meeting",
      "`despawn`, `disable`, `physics.removeBody` or `teleport`",
      "A release to a pool ends at the end of the frame: that `move()` goes on.",
      "`die()` can run twice in one frame",
      "`if (dead) return;`",
    ],
  ],
  [
    PAGES[1],
    "## Rencontrer d'autres corps",
    [
      "if (!enemies.has(other)) return;",
      "Le sol est signalé aussi ; un chunk de tilemap ne l'est pas.",
      "Un héros immobile appelle `move()` avec une vitesse nulle",
      "par slot d'entité, puis ce que le déplacement heurte",
      "Un `move()` fait dans un callback n'oublie personne",
      "Au plus 16 sont listées",
      "`contact` est un nouvel objet à chaque rencontre",
      "`despawn`, `disable`, `physics.removeBody` ou `teleport`",
      "Un retour au pool prend effet à la fin de la frame : ce `move()` continue.",
      "`die()` peut tourner deux fois dans une frame",
      "`if (dead) return;`",
    ],
  ],
] as const;
const SAID_3D_MEET = [
  [
    PAGES[0],
    "## Meet other bodies",
    [
      "tells the hero who it meets, in 2D and in 3D.",
      "In 3D, +Y is up: `contact.normalY > 0.7` says the body is under the hero, and `contact` has a `normalZ` too.",
    ],
    "## Hero and enemies",
    "In 3D the callback is the same: `contact.normalY > 0.7` means the hero is on top, and `hero.teleport(x, y, z)` puts it back.",
  ],
  [
    PAGES[1],
    "## Rencontrer d'autres corps",
    [
      "signale au héros qui il rencontre, en 2D et en 3D.",
      "En 3D, +Y est vers le haut : `contact.normalY > 0.7` dit que le corps est sous le héros, et `contact` a aussi un `normalZ`.",
    ],
    "## Héros et ennemis",
    "En 3D, le callback est le même : `contact.normalY > 0.7` veut dire que le héros est dessus, et `hero.teleport(x, y, z)` le replace.",
  ],
] as const;
/** What the hero part of each guide says: the three kinds, the event and the pool. */
const SAID_HERO = [
  [
    PAGES[0],
    "## Meet other bodies",
    "## Hero and enemies",
    [
      "- An enemy: `onMeet` tells of it, and `contact.normalY` says which side.",
      "- A platform: `onMeet` tells of it too. Leave it alone: it carries the hero, there is nothing to write.",
      "- A sensor: `onMeet` says nothing of it. Use `onEnter`, on the sensor or on the hero's collider. It tells of any body, so sort or use groups.",
      "A hero gets no `onContact` from a kinematic enemy or from the floor: `onMeet` is the event for it.",
      "[Meet other bodies](#meet-other-bodies)",
      "needs a component in its prefab, or its body stays after a release ([`CORE:ACTOR_POOL_NO_COMPONENT`](/api/errors#core-actor-pool-no-component)).",
    ],
  ],
  [
    PAGES[1],
    "## Rencontrer d'autres corps",
    "## Héros et ennemis",
    [
      "- Un ennemi : `onMeet` le signale, et `contact.normalY` dit de quel côté.",
      "- Une plateforme : `onMeet` la signale aussi. Laissez-la : elle porte le héros, il n'y a rien à écrire.",
      "- Un capteur : `onMeet` n'en dit rien. Utilisez `onEnter`, sur le capteur ou sur le collider du héros. Il signale tous les corps : triez ou utilisez des groupes.",
      "Un héros ne reçoit aucun `onContact` d'un ennemi cinématique ni du sol : `onMeet` est l'événement pour cela.",
      "[Rencontrer d'autres corps](#rencontrer-d-autres-corps)",
      "a besoin d'un composant dans son prefab, sinon son corps reste après un retour au pool ([`CORE:ACTOR_POOL_NO_COMPONENT`](/fr/api/errors#core-actor-pool-no-component)).",
    ],
  ],
] as const;
/** What the example of the hero part does. */
const HERO_CODE = [
  "useKinematicBody()",
  ".setVelocity(",
  "squash: () => self.release()",
  "sensor: true",
  ".onEnter(() => self.release())",
  'defineCollisions({ hero: ["ground", "enemy", "coin"], enemy: ["ground"], ground: [], coin: [] })',
  "group: Groups.hero",
  "group: Groups.enemy",
  "group: Groups.coin",
  "useActorLookup(",
  ".onMeet(",
  "const enemy = enemies.get(other);",
  "if (!enemy) return;",
  "contact.normalY < -0.7",
  "enemy.squash()",
  "jump.isJustTriggered",
];
/** What each guide and each composable says of a `move()` in a pause. */
const SAID_PAUSE = [
  [PAGES[0], "## Grounded", "A `move()` with a `dt` of 0, as in a pause, does nothing"],
  [PAGES[1], "## Au sol", "Un `move()` avec un `dt` de 0, comme pendant une pause, ne fait rien"],
] as const;
/** What each guide says of a 3D lift that goes down under a hero whose snap is off. */
const SAID_NO_SNAP = [
  [
    PAGES[0],
    "## Options",
    "With `snapToGround: 0`, a hero on a 3D lift that goes down is still grounded and carried, and keeps the gap of the first frame.",
  ],
  [
    PAGES[1],
    "## Options",
    "Avec `snapToGround: 0`, un héros sur un ascenseur 3D qui descend reste au sol et porté, et garde l'écart de la première frame.",
  ],
] as const;
/** What each guide says of a 3D kinematic body that does not come at the hero. */
const SAID_NO_DRAG = [
  [
    PAGES[0],
    "## Slopes, steps, platforms, pushing in 3D",
    [
      "A kinematic body that moves away from the hero, or slides along its own face, does not drag it along, unless another one near it comes at it.",
      "A platform under its feet still carries it.",
    ],
  ],
  [
    PAGES[1],
    "## Pentes, marches, plateformes, poussée en 3D",
    [
      "Un corps cinématique qui s'éloigne du héros, ou qui glisse le long de sa propre face, ne l'entraîne pas, sauf si un autre, tout près, vient sur lui.",
      "Une plateforme sous ses pieds le porte toujours.",
    ],
  ],
] as const;
/** What each guide says of a 3D kinematic body that comes at the hero, and the limits. */
const SAID_PUSH = [
  [
    PAGES[0],
    "## Slopes, steps, platforms, pushing in 3D",
    [
      "A kinematic body that comes at the side of the hero, a door for one, pushes the hero, standing or walking. A static wall stops the push.",
    ],
  ],
  [
    PAGES[1],
    "## Pentes, marches, plateformes, poussée en 3D",
    [
      "Un corps cinématique qui vient sur le côté du héros, une porte par exemple, le pousse, qu'il soit immobile ou en marche. Un mur statique arrête la poussée.",
    ],
  ],
] as const;
/** What each guide says of a still hero between a 3D door and a thin wall, then of a climb. */
const SAID_STILL = [
  [
    PAGES[0],
    "## Slopes, steps, platforms, pushing in 3D",
    [
      "A door does not push a hero who stands still through a static wall, even a thin one: a push never takes the centre of their collider through a static solid, except to leave one that holds it.",
      "A triangle mesh holds it only where it closes around it with every face turned outward: a room made that way holds a hero who is in it, so its walls do not stop the push. In a mesh wall that misses a face, has faces turned inward or has another face of its mesh inside it, a still hero who starts there stays.",
      "A kinematic wall does not hold the hero that way.",
    ],
    "\n\nWith either value of `slideOnSteepSlopes`, a hero that a door crushes against a wall or a crate can climb on it.\n\n",
  ],
  [
    PAGES[1],
    "## Pentes, marches, plateformes, poussée en 3D",
    [
      "Une porte ne pousse pas un héros immobile à travers un mur statique, même mince : une poussée ne fait jamais traverser un solide statique au centre de son collider, sauf pour sortir de celui qui le contient.",
      "Un maillage de triangles ne le contient que s'il se ferme autour de lui avec toutes ses faces tournées vers l'extérieur : une pièce faite ainsi contient le héros qui s'y trouve, ses murs n'arrêtent donc pas la poussée. Dans un mur en maillage à qui il manque une face, aux faces tournées vers l'intérieur ou traversé par une autre face du même maillage, un héros immobile qui y part y reste.",
      "Un mur cinématique ne retient pas ainsi le héros.",
    ],
    "\n\nAvec l'une ou l'autre valeur de `slideOnSteepSlopes`, un héros qu'une porte écrase contre un mur ou une caisse peut grimper dessus.\n\n",
  ],
] as const;
/** What the door runs give, with the sentence that follows them in each guide. */
const SAID_DOOR_RUNS = [
  [
    PAGES[0],
    "## Slopes, steps, platforms, pushing in 3D",
    [
      "Of 3,240 runs, none ended behind the wall, for a capsule as for a box, with a vertical speed of 0 on the ground as with gravity added at each frame, on a static floor as on a still kinematic one (wall 0.1 or 0.2 m thick, 0 to 0.3 m behind the hero, doors at 0.25 to 8 m/s, 30, 60 and 120 Hz).",
      "Nor did any of 5,760 runs between two doors that come at once in a corner of thin walls.",
      "Where the push would go through a static solid, the hero stays, inside the door and the wall, until the door opens: with a vertical speed of 0 on a static floor, 1 of the 3,240 runs of a capsule or of a box, up to 0.21 m in the wall, and 452 of those of a ball, up to 0.3 m; in the corner, 771 of the 5,760 runs of a capsule, up to 0.3 m.",
      "With gravity added at each frame, none of the 3,240 runs of a capsule, a ball or a box on a static floor ends in the wall, but 1 of those of a capsule on a still kinematic floor does, up to 0.21 m, until the door opens.",
      "A kinematic wall does not hold the hero that way. A hero who walks along the door ended behind a thin wall in none of 12,960 runs of a capsule.\n\n",
    ],
  ],
  [
    PAGES[1],
    "## Pentes, marches, plateformes, poussée en 3D",
    [
      "Sur 3240 essais, aucun ne finit derrière le mur, pour une capsule comme pour une boîte, avec une vitesse verticale nulle au sol comme avec la gravité ajoutée à chaque frame, sur un sol statique comme sur un sol cinématique immobile (mur de 0.1 ou 0.2 m d'épaisseur, de 0 à 0.3 m derrière le héros, portes de 0.25 à 8 m/s, à 30, 60 et 120 Hz).",
      "Aucun non plus sur 5760 essais entre deux portes qui viennent en même temps dans un coin de murs fins.",
      "Quand la poussée traverserait un solide statique, le héros reste sur place, dans la porte et le mur, jusqu'à ce que la porte s'ouvre : avec une vitesse verticale nulle sur un sol statique, 1 essai sur 3240 d'une capsule ou d'une boîte, jusqu'à 0.21 m dans le mur, et 452 de ceux d'une boule, jusqu'à 0.3 m ; dans le coin, 771 essais sur 5760 d'une capsule, jusqu'à 0.3 m.",
      "Avec la gravité ajoutée à chaque frame, aucun des 3240 essais d'une capsule, d'une boule ou d'une boîte sur un sol statique ne finit dans le mur, mais 1 de ceux d'une capsule sur un sol cinématique immobile, jusqu'à 0.21 m, jusqu'à l'ouverture de la porte.",
      "Un mur cinématique ne retient pas ainsi le héros. Un héros qui marche le long de la porte n'a fini derrière un mur mince dans aucun des 12 960 essais d'une capsule.\n\n",
    ],
  ],
] as const;
/** What each guide says of a 3D door that stays inside the hero, after the other limits. */
const SAID_ENTERS = [
  [
    PAGES[0],
    "## Slopes, steps, platforms, pushing in 3D",
    "of 12,960 runs of a capsule.",
    "A door can also stay inside the hero while it pushes, without going through: about 0.13 m at 4 m/s and 0.27 m at 8 m/s for a hero who stands still on a still floor (default options, 30 Hz), less with a slower door, and a walking hero can be entered too.",
  ],
  [
    PAGES[1],
    "## Pentes, marches, plateformes, poussée en 3D",
    "des 12 960 essais d'une capsule.",
    "Une porte peut aussi rester enfoncée dans le héros pendant qu'elle le pousse, sans le traverser : d'environ 0.13 m à 4 m/s et 0.27 m à 8 m/s pour un héros immobile sur un sol immobile (options par défaut, 30 Hz), moins avec une porte plus lente, et elle peut aussi entrer dans un héros en marche.",
  ],
] as const;
/** What each guide says of how big a 3D floor can be, and of what was not tried. */
const SAID_FLOOR = [
  [
    PAGES[0],
    "## Slopes, steps, platforms, pushing in 3D",
    [
      "A box floor holds a hero made of one box or of several from 1 to 500 m of half size, with or without `stepHeight` and `snapToGround`.",
      "A convex hull hero can fall through a big box floor too (seen from 50 m).",
    ],
    [
      "with a half size over 10 m holds a box hero",
      "from about 9 m of half size",
      "253 sank at 10.1 m",
      "A box hero can sink into a floor smaller than 10 m too",
      "a hero of one box from 1 to 500 m",
      "several boxes can still sink",
      "Not tried: a convex hull hero, and a floor that is a compound",
    ],
  ],
  [
    PAGES[1],
    "## Pentes, marches, plateformes, poussée en 3D",
    [
      "Un sol en boîte porte un héros fait d'une ou de plusieurs boîtes de 1 à 500 m de demi-taille, avec ou sans `stepHeight` et `snapToGround`.",
      "Un héros en enveloppe convexe peut aussi passer à travers un grand sol en boîte (vu à partir de 50 m).",
    ],
    [
      "de plus de 10 m de demi-taille porte un héros en boîte",
      "à partir d'environ 9 m de demi-taille",
      "253 s'enfoncent à 10.1 m",
      "Un héros en boîte peut aussi s'enfoncer dans un sol de moins de 10 m",
      "un héros d'une seule boîte de 1 à 500 m",
      "plusieurs boîtes peut encore s'enfoncer",
      "Non essayés : un héros en enveloppe convexe, et un sol composé",
    ],
  ],
] as const;
/** What each guide says of the floors that hold a round 3D hero, and what it says no more. */
const SAID_ROUND_FLOOR = [
  [
    PAGES[0],
    "## Slopes, steps, platforms, pushing in 3D",
    [
      "A capsule, a ball and a compound of them do not sink into one either: none of 11,520 runs on flat floors of 5 to 1,500 m, and none of 3,600 runs of a capsule or a ball on floors of 10 to 200 m, flat or tilted by 5 to 44 degrees.",
      "On a floor that is a compound, a convex mesh or a heightfield, a box can sink or fall through, from 5 m of half size.",
      "On a triangle floor, a hero can rest low: a few millimetres for a box, rarely 0.08 m (seen from 50 m), and up to 5 mm for a capsule or a ball on a flat one.",
      "On a compound, a convex mesh, a heightfield or a triangle floor of 10 to 200 m, flat or tilted by up to 44 degrees, a capsule and a ball do not sink: none of 14,400 runs.",
      "On a mesh of two triangles of 100 or 1,000 m, tilted by 5, 20 or 40 degrees, a capsule, a ball and a compound that walk up it sink 5 mm at most, and none that falls from 3 m goes through.",
      "On triangles of 1,000 m, a walk can very rarely stop the engine, by a panic of the physics library (3 of 7,200 walks, none on triangles of 100 m): cut a large ground into smaller triangles.",
      "Not tried: a box hero on a floor tilted by more than 5 degrees, and a convex hull hero on a floor other than a box.",
    ],
    [
      "A capsule can still sink into a flat box floor",
      "Not tried: a ball hero",
      "but they do when it is tilted by 30 or 44 degrees",
    ],
  ],
  [
    PAGES[1],
    "## Pentes, marches, plateformes, poussée en 3D",
    [
      "Une capsule, une boule et un composé des deux ne s'y enfoncent pas non plus : aucun sur 11 520 essais sur des sols plats de 5 à 1500 m, et aucun sur 3600 essais d'une capsule ou d'une boule sur des sols de 10 à 200 m, plats ou inclinés de 5 à 44 degrés.",
      "Sur un sol composé, en maillage convexe ou en carte de hauteurs, une boîte peut s'enfoncer ou passer à travers, à partir de 5 m de demi-taille.",
      "Sur un sol en triangles, un héros peut reposer trop bas : quelques millimètres pour une boîte, rarement 0.08 m (vu à partir de 50 m), et jusqu'à 5 mm pour une capsule ou une boule sur un sol plat.",
      "Sur un sol composé, en maillage convexe, en carte de hauteurs ou en triangles de 10 à 200 m, plat ou incliné de 44 degrés au plus, une capsule et une boule ne s'enfoncent pas : aucun sur 14 400 essais.",
      "Sur un maillage de deux triangles de 100 ou 1000 m, incliné de 5, 20 ou 40 degrés, une capsule, une boule et un composé qui le montent s'enfoncent de 5 mm au plus, et aucun qui tombe de 3 m ne passe à travers.",
      "Sur des triangles de 1000 m, un déplacement peut très rarement arrêter le moteur, par une panique de la bibliothèque de physique (3 trajets sur 7200, aucun sur des triangles de 100 m) : découpez un grand sol en triangles plus petits.",
      "Non essayés : un héros en boîte sur un sol incliné de plus de 5 degrés, et un héros en enveloppe convexe sur un autre sol qu'une boîte.",
    ],
    [
      "Une capsule peut encore s'enfoncer dans un sol plat en boîte",
      "Non essayés : un héros en boule",
      "mais s'enfoncent quand il est incliné de 30 ou 44 degrés",
    ],
  ],
] as const;
/** What each guide says of a round 3D hero on triangles, and of the engine that no walk stops. */
const SAID_NO_STOP = [
  [
    PAGES[0],
    "## Slopes, steps, platforms, pushing in 3D",
    [
      "A capsule, a ball and a compound of them are cast against each triangle of a mesh and of a heightfield by exact geometry: they do not sink into it, and a large triangle does not stop the engine.",
      "On flat and tilted meshes and flat heightfields of 50 and 500 m of half size, tilted by up to 44 degrees, on triangles of 1 to 1,000 m, none of 10,560 walks and falls ends more than 0.1 mm under the rest height, nor does any of 480 walks on uneven heightfields.",
      "With a half size of 1,500 m, tilted by 40 degrees, on two triangles, a capsule or a compound that walks up can be held back: 86 of 240 walks of 2 s go less than half of the way asked, none on triangles of 10 m.",
    ],
    ["stop the engine, by a panic", "cut a large ground into smaller triangles"],
  ],
  [
    PAGES[1],
    "## Pentes, marches, plateformes, poussée en 3D",
    [
      "Une capsule, une boule et un composé des deux sont lancés contre chaque triangle d'un maillage et d'une carte de hauteurs par une géométrie exacte : ils ne s'y enfoncent pas, et un grand triangle n'arrête pas le moteur.",
      "Sur des maillages plats et inclinés et des cartes de hauteurs plates de 50 et 500 m de demi-taille, inclinés de 44 degrés au plus, en triangles de 1 à 1000 m, aucun des 10 560 trajets et chutes ne finit à plus de 0.1 mm sous la hauteur de repos, ni aucun des 480 trajets sur des cartes de hauteurs en relief.",
      "Avec une demi-taille de 1500 m, inclinée de 40 degrés, sur deux triangles, une capsule ou un composé qui monte peut être freiné : 86 trajets de 2 s sur 240 font moins de la moitié du chemin demandé, aucun en triangles de 10 m.",
    ],
    ["par une panique de la bibliothèque", "découpez un grand sol en triangles plus petits"],
  ],
] as const;
/** What each guide says of how a round 3D hero climbs a step, the jump first. */
const SAID_CLIMB = [
  [
    PAGES[0],
    "## Slopes, steps, platforms, pushing in 3D",
    [
      "A step up to `stepHeight` is climbed, unless it is a dynamic body: that one is pushed.",
      "- A jump must clear the ledge: a hero in the air is not lifted onto a ledge it touches.",
      "A hero stands on an edge that is under its round bottom at less than `slopeLimit`: with a radius of 0.3 and the default options, a jump can still end on the ledge when the feet are at most 0.07 m under its top.",
      "The height of a step counts from the ground that carries the hero, not from the floor below it.",
      "it has no smallest tread: capsules climbed stairs with treads of 0.15 to 0.6 m in all of 43,200 runs.",
      "There must be room for the hero on top of the step.",
      "`(radius + skinWidth) * (1 - sin(slopeLimit))`, 0.094 m with a radius of 0.3 and the default options.",
      "The hero rises over several frames",
      "Off a step, a hero can come down by up to 282 mm in one frame at 30 Hz (273 mm before this rule), with a vertical speed of -3 and `snapToGround: 0.2`.",
      "A platform that comes at the hero at 30 Hz can enter it by up to 12.6 mm.",
      "On a step made of triangles, a very slow hero (0.02 or 0.1 m/s) can fall back for one frame by up to 0.24 m, then climb again.",
    ],
  ],
  [
    PAGES[1],
    "## Pentes, marches, plateformes, poussée en 3D",
    [
      "Une marche jusqu'à `stepHeight` est franchie, sauf si c'est un corps dynamique : celui-là est poussé.",
      "- Un saut doit passer le rebord : un héros en l'air n'est pas hissé sur un rebord qu'il touche.",
      "Un héros tient sur une arête qui est sous son bas arrondi à moins de `slopeLimit` : avec un rayon de 0.3 et les options par défaut, un saut peut encore finir sur le rebord quand les pieds sont à 0.07 m au plus sous son haut.",
      "La hauteur d'une marche se compte depuis le sol qui porte le héros, pas depuis le sol en dessous.",
      "sans profondeur minimale : des capsules ont monté des escaliers de 0.15 à 0.6 m de profondeur de marche dans la totalité de 43 200 essais.",
      "Il faut de la place pour le héros en haut de la marche.",
      "`(radius + skinWidth) * (1 - sin(slopeLimit))`, soit 0.094 m avec un rayon de 0.3 et les options par défaut.",
      "Le héros monte sur plusieurs frames",
      "En descendant d'une marche, un héros peut descendre jusqu'à 282 mm en une frame à 30 Hz (273 mm avant cette règle), avec une vitesse verticale de -3 et `snapToGround: 0.2`.",
      "Une plateforme qui vient sur le héros à 30 Hz peut entrer en lui jusqu'à 12.6 mm.",
      "Sur une marche en triangles, un héros très lent (0.02 ou 0.1 m/s) peut retomber une frame, jusqu'à 0.24 m, puis remonter.",
    ],
  ],
] as const;
/** What each guide says of the collider of a 3D hero, with a hero whose origin is at its feet. */
const SAID_COLLIDER = [
  [
    PAGES[0],
    "## In 3D",
    [
      "The first solid collider that is on counts, at its offset and its turn.",
      "A sensor and a collider that is off do not count.",
      "useCapsuleCollider({ radius: 0.3, height: 1, offsetY: 0.8 })",
    ],
  ],
  [
    PAGES[1],
    "## En 3D",
    [
      "Le premier collider solide et actif compte, à son décalage et avec sa rotation.",
      "Un capteur et un collider désactivé ne comptent pas.",
      "useCapsuleCollider({ radius: 0.3, height: 1, offsetY: 0.8 })",
    ],
  ],
] as const;
const CONTROLLER_SECTIONS = [
  [
    "docs/physics/physics3d-composables.md",
    "### 3D Character Controller",
    "(/physics/character-controller)",
  ],
  [
    "docs/fr/physics/physics3d-composables.md",
    "### Contrôleur de personnage 3D",
    "(/fr/physics/character-controller)",
  ],
] as const;

/** What each guide says of `face`, and the sentence it made false. */
const SAID_FACE = [
  [
    PAGES[0],
    "## Turn the hero",
    [
      "`hero.face(x, z)` turns a 3D hero around Y, so that its front, +Z, looks along `(x, z)`.",
      "a world direction of any length, under a parent too",
      "Its node and its colliders are turned after the next physics step, and stay so.",
      "`(0, 0)` keeps the last direction.",
      "A turn that does not fit waits",
      "A part apart from the body, with a gap between them, can land behind a thin wall",
      "`PHYSICS3D:INVALID_QUERY`",
    ],
    "In 2D it does not turn the actor.",
    "It does not turn the actor.",
  ],
  [
    PAGES[1],
    "## Tourner le héros",
    [
      "`hero.face(x, z)` tourne un héros 3D autour de Y, pour que son avant, +Z, regarde vers `(x, z)`.",
      "une direction du monde de n'importe quelle longueur, avec un parent aussi",
      "Son nœud et ses colliders sont tournés après le pas physique suivant, et le restent.",
      "`(0, 0)` garde la dernière direction.",
      "Une rotation qui ne passe pas attend",
      "Une partie séparée du corps, avec un vide entre les deux, peut se retrouver derrière un mur mince",
      "`PHYSICS3D:INVALID_QUERY`",
    ],
    "En 2D, il ne fait pas tourner l'acteur.",
    "Il ne fait pas tourner l'acteur.",
  ],
] as const;

const at = (file: string): URL => new URL(`../../../${file}`, import.meta.url);
const textOf = (file: string): string => readFileSync(at(file), "utf8");

/** The section under `heading`, up to the next heading of its level or above. */
function sectionOf(file: string, heading: string): string {
  const [, after] = textOf(file).split(`\n${heading}\n`);
  expect(after, `${file}: ${heading}`).toBeDefined();
  const level = heading.indexOf(" ");
  const [own = ""] = (after ?? "").split(new RegExp(`^#{1,${level}} `, "m"));
  return own;
}

describe("character controller guide", () => {
  it("example compiles", () => {
    for (const file of PAGES) {
      const fences = fencesOf(file);
      expect(fences.some((fence) => fence.code.includes("useCharacterController({"))).toBe(true);
      expect(fences.map((fence) => fence.tag)).toEqual(fences.map(() => "check"));
      expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
      expect(readFileSync(at(file), "utf8")).toContain(SIGNATURE);
    }
  });

  it("3D collider", () => {
    for (const [file, heading, said] of SAID_COLLIDER) {
      const section = sectionOf(file, heading);
      for (const sentence of said) expect(section, file).toContain(sentence);
    }
  });

  it("menus and same code", () => {
    const [en, fr] = PAGES.map((file) => fencesOf(file).map((fence) => fence.code));
    expect(fr).toEqual(en);
    const menus = readFileSync(at("docs/.vitepress/config.ts"), "utf8");
    expect(menus).toContain("link: '/physics/character-controller'");
    expect(menus).toContain("link: '/fr/physics/character-controller'");
  });

  it("jump on the triggered state", () => {
    const sources = ["physics2d", "physics3d"].map(
      (name) => `packages/${name}/src/composables/use-character-controller.ts`,
    );
    for (const file of [...PAGES, ...sources]) {
      expect(textOf(file), file).toContain("(jump.isJustTriggered ?");
      expect(textOf(file), file).not.toContain("jump.pressed");
    }
  });

  it("shows the 2D hero", () => {
    for (const file of PAGES) {
      const heroes = fencesOf(file).filter((fence) => fence.code.includes('"@gwenjs/physics2d"'));
      const code = heroes.map((fence) => fence.code).join("\n");
      expect(code, file).toContain("useCharacterController({");
      expect(code, file).toContain(LOOP_2D);
      expect(readFileSync(at(file), "utf8"), file).toContain("`gravity.y < 0`");
    }
  });

  it("API pages list the controller", () => {
    for (const page of API_PAGES) {
      const text = readFileSync(at(`docs/${page}.md`), "utf8");
      const [, entry = ""] = text.split(/^#+ useCharacterController\(options\?\).*$/m);
      const [own = ""] = entry.split(/^##/m);
      expect(own, page).toContain("UseCharacterControllerHandle");
      expect(own, page).toContain("/physics/character-controller");
      expect(own, page).not.toContain("```");
    }
  });

  it("tells 2D platforms and limits", () => {
    for (const [file, heading, said] of SAID_2D) {
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
    }
  });

  it("tells how a hero is teleported", () => {
    for (const [file, heading, said, stale] of SAID_TELEPORT) {
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
      expect(textOf(file), file).not.toContain(stale);
    }
    for (const page of API_PAGES) {
      const [, entry = ""] = textOf(`docs/${page}.md`).split(
        /^#+ useCharacterController\(options\?\).*$/m,
      );
      const [own = ""] = entry.split(/^##/m);
      expect(own, page).toContain("`teleport(");
    }
  });

  it("world numbers", () => {
    for (const [file, heading, words] of [
      [PAGES[0], "## Teleport", "The numbers are world units, under a parent too."],
      [PAGES[1], "## Téléporter", "Les nombres sont en unités du monde, avec un parent aussi."],
    ] as const) {
      expect(sectionOf(file, heading), file).toContain(words);
    }
    const source = textOf("packages/physics3d/src/composables/use-character-controller.ts");
    const [above = ""] = source.split("teleport(x: number, y: number, z: number): void;");
    const doc = above.slice(above.lastIndexOf("/**")).replace(/\s*\*\s*/g, " ");
    expect(doc).toContain("under a parent too");
    expect(source.replace(/\s*\*\s*/g, " ")).not.toContain("local to the parent");
  });

  it("tells how a hero meets", () => {
    for (const [file, heading, said] of SAID_MEET) {
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
    }
    for (const page of ["api/physics2d", "fr/api/physics2d"]) {
      const [, entry = ""] = textOf(`docs/${page}.md`).split(
        /^#+ useCharacterController\(options\?\).*$/m,
      );
      const [own = ""] = entry.split(/^##/m);
      expect(own, page).toContain("`onMeet(");
    }
  });

  it("tells how a 3D hero meets", () => {
    for (const page of ["api/physics3d", "fr/api/physics3d"]) {
      const [, entry = ""] = textOf(`docs/${page}.md`).split(
        /^#+ useCharacterController\(options\?\).*$/m,
      );
      const [own = ""] = entry.split(/^##/m);
      expect(own, page).toContain("`onMeet(");
    }
    for (const [file, meet, said, hero, sentence] of SAID_3D_MEET) {
      for (const words of said) expect(sectionOf(file, meet), file).toContain(words);
      expect(sectionOf(file, hero), file).toContain(sentence);
    }
  });

  it("tells how a 3D hero turns", () => {
    for (const [file, heading, said, only2d, stale] of SAID_FACE) {
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
      expect(textOf(file), file).toContain(only2d);
      expect(textOf(file), file).not.toContain(stale);
    }
    for (const page of ["api/physics3d", "fr/api/physics3d"]) {
      const [, entry = ""] = textOf(`docs/${page}.md`).split(
        /^#+ useCharacterController\(options\?\).*$/m,
      );
      const [own = ""] = entry.split(/^##/m);
      expect(own, page).toContain("`face(x, z)`");
    }
  });

  it("tells how a hero and its enemies meet", () => {
    for (const [file, before, heading, said] of SAID_HERO) {
      const headings = textOf(file)
        .split("\n")
        .filter((line) => line.startsWith("## "));
      expect(headings[headings.indexOf(before) + 1], file).toBe(heading);
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
      const fences = extractFences(section, file).filter((fence) => fence.language === "ts");
      expect(
        fences.map((fence) => fence.tag),
        file,
      ).toEqual(["check"]);
      const code = fences.map((fence) => fence.code).join("\n");
      for (const words of HERO_CODE) expect(code, file).toContain(words);
      expect(code, file).toMatch(/\.teleport\(.*\);\s+velocity\.y = 0;/);
    }
  });

  it("says that a move of dt 0 does nothing", () => {
    for (const [file, heading, words] of SAID_PAUSE) {
      expect(sectionOf(file, heading), file).toContain(words);
    }
    for (const [name, vector] of [
      ["physics2d", "Vec2"],
      ["physics3d", "Vec3"],
    ] as const) {
      const source = textOf(`packages/${name}/src/composables/use-character-controller.ts`);
      const [above = ""] = source.split(`move(velocity: ${vector}, dt: number): void;`);
      const doc = above.slice(above.lastIndexOf("/**")).replace(/\s*\*\s*/g, " ");
      expect(doc, name).toContain("A `dt` of 0, as in a pause, does nothing");
    }
  });

  it("says what a 3D lift does without snap", () => {
    for (const [file, heading, words] of SAID_NO_SNAP) {
      expect(sectionOf(file, heading), file).toContain(words);
    }
  });

  it("a 3D body that moves away drags nobody", () => {
    for (const [file, heading, said] of SAID_NO_DRAG) {
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
    }
  });

  it("a 3D door that comes pushes the hero", () => {
    for (const [file, heading, said] of SAID_PUSH) {
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
    }
  });

  it("says that a 3D door does not push a still hero through a thin wall, and where the hero stays", () => {
    for (const [file, heading, said, climb] of SAID_STILL) {
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
      expect(section, file).toContain(climb);
      expect(section.indexOf(climb), file).toBeGreaterThan(section.indexOf(said[0]));
    }
  });

  it("says what the door runs give a round 3D hero", () => {
    for (const [file, heading, said] of SAID_DOOR_RUNS) {
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
    }
  });

  it("tells when a 3D door enters the hero", () => {
    for (const [file, heading, before, sentence] of SAID_ENTERS) {
      expect(sectionOf(file, heading), file).toContain(`${before}\n\n${sentence}\n\n`);
    }
  });

  it("says what floor limit is left in 3D", () => {
    for (const [file, heading, said, gone] of SAID_FLOOR) {
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
      for (const words of gone) expect(section, file).not.toContain(words);
    }
  });

  it("says which floors hold a round 3D hero", () => {
    for (const [file, heading, said, gone] of SAID_ROUND_FLOOR) {
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
      for (const words of gone) expect(section, file).not.toContain(words);
    }
  });

  it("says no triangle stops the engine for a round 3D hero", () => {
    for (const [file, heading, said, gone] of SAID_NO_STOP) {
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
      for (const words of gone) expect(section, file).not.toContain(words);
    }
  });

  it("says what step a round 3D hero climbs", () => {
    for (const [file, heading, said] of SAID_CLIMB) {
      const section = sectionOf(file, heading);
      for (const words of said) expect(section, file).toContain(words);
    }
  });

  it("says in the source that a 3D door that comes pushes", () => {
    const source = textOf("crates/gwen-core/src/physics3d/world/character.rs");
    const [above = ""] = source.split("pub fn character_controller_move(");
    const doc = above.slice(above.lastIndexOf("\n\n")).replace(/\s*\/\/\/\s*/g, " ");
    expect(doc).toContain("A kinematic body that comes at the side of the character pushes it");
  });

  it("says that dt 0 is not the last move", () => {
    const source = textOf("packages/physics3d/src/types/joints.ts");
    const [, handle = ""] = source.split("export interface CharacterControllerHandle {");
    for (const member of [
      "readonly isGrounded: boolean;",
      "readonly lastTranslation: Vec3;",
      "move(desiredVelocity: Vec3, dt: number): void;",
    ]) {
      const [above = ""] = handle.split(member);
      const doc = above.slice(above.lastIndexOf("/**")).replace(/\s*\*\s*/g, " ");
      expect(doc, member).toContain("A `dt` of 0 does not count");
    }
  });

  it("3D composables page sends to the guide", () => {
    for (const [file, heading, link] of CONTROLLER_SECTIONS) {
      const section = sectionOf(file, heading);
      expect(section, file).toContain(link);
      expect(section, file).not.toContain("```");
      expect(section, file).not.toContain("castRay");
    }
  });

  it("controller sources are current", () => {
    const source = textOf("packages/physics3d/src/composables/use-character-controller.ts");
    const [above = ""] = source.split("move(velocity: Vec3, dt: number): void;");
    const doc = above.slice(above.lastIndexOf("/**"));
    expect(doc).toContain("PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED");
    const pose = textOf("packages/physics3d/src/composables/body-pose.ts");
    expect(pose).toContain("the four body composables");
  });
});
