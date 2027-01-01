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
      "Of 3,240 runs, none ended behind the wall, for a capsule as for a box, with a vertical speed of 0 on the ground as with gravity added at each frame, on a static floor as on a still kinematic one (wall 0.1 or 0.2 m thick, 0 to 0.3 m behind the hero, doors at 0.25 to 8 m/s, 30, 60 and 120 Hz).",
      "Nor did any of 5,760 runs between two doors that come at once in a corner of thin walls.",
      "Where the push would go through a static solid, the hero stays, inside the door and the wall, until the door opens: with a vertical speed of 0, 6 of the 3,240 runs of a capsule on a static floor, up to 0.21 m in the wall, and 2,873 of the 5,760 runs of a capsule in the corner, up to 0.3 m.",
      "With gravity added at each frame, 2 of the 3,240 runs of a capsule end inside the wall, up to 0.11 m, after the door has opened, as before.",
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
      "Sur 3240 essais, aucun ne finit derrière le mur, pour une capsule comme pour une boîte, avec une vitesse verticale nulle au sol comme avec la gravité ajoutée à chaque frame, sur un sol statique comme sur un sol cinématique immobile (mur de 0.1 ou 0.2 m d'épaisseur, de 0 à 0.3 m derrière le héros, portes de 0.25 à 8 m/s, à 30, 60 et 120 Hz).",
      "Aucun non plus sur 5760 essais entre deux portes qui viennent en même temps dans un coin de murs fins.",
      "Quand la poussée traverserait un solide statique, le héros reste sur place, dans la porte et le mur, jusqu'à ce que la porte s'ouvre : avec une vitesse verticale nulle, 6 essais sur 3240 d'une capsule sur un sol statique, jusqu'à 0.21 m dans le mur, et 2873 essais sur 5760 d'une capsule dans le coin, jusqu'à 0.3 m.",
      "Avec la gravité ajoutée à chaque frame, 2 essais sur 3240 d'une capsule finissent dans le mur, jusqu'à 0.11 m, après l'ouverture de la porte, comme avant.",
      "Un mur cinématique ne retient pas ainsi le héros.",
    ],
    "\n\nAvec l'une ou l'autre valeur de `slideOnSteepSlopes`, un héros qu'une porte écrase contre un mur ou une caisse peut grimper dessus.\n\n",
  ],
] as const;
/** What each guide says of a walking hero a 3D door takes through a thin wall. */
const SAID_WALKING = [
  [
    PAGES[0],
    "## Slopes, steps, platforms, pushing in 3D",
    "A kinematic wall does not hold the hero that way.",
    "A hero who walks along the door can end behind a thin wall, even with gravity added at each frame, but very rarely: 1 of 12,960 runs.",
  ],
  [
    PAGES[1],
    "## Pentes, marches, plateformes, poussée en 3D",
    "Un mur cinématique ne retient pas ainsi le héros.",
    "Un héros qui marche le long de la porte peut finir derrière un mur mince, même avec la gravité ajoutée à chaque frame, mais très rarement : 1 essai sur 12 960.",
  ],
] as const;
/** What each guide says of a 3D door that stays inside the hero, after the other limits. */
const SAID_ENTERS = [
  [
    PAGES[0],
    "## Slopes, steps, platforms, pushing in 3D",
    "1 of 12,960 runs.",
    "A door can also stay inside the hero while it pushes, without going through: about 0.13 m at 4 m/s and 0.27 m at 8 m/s for a hero who stands still on a still floor (default options, 30 Hz), less with a slower door, and a walking hero can be entered too.",
  ],
  [
    PAGES[1],
    "## Pentes, marches, plateformes, poussée en 3D",
    "1 essai sur 12 960.",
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
      "A capsule can still sink into a flat box floor: seen from 4.5 m of half size, and from 1.5 m for a compound of one capsule.",
      "`snapToGround: 0` does not protect that compound: it sank from 2.25 m.",
      "With `snapToGround: 0`, a capsule alone did not sink up to 50 m, but it did at 200 m.",
      "On a floor that is a compound, a convex mesh or a heightfield, a hero can sink or fall through: a box from 5 m of half size, a capsule from 10 m.",
      "A convex hull hero can fall through a big box floor too (seen from 50 m).",
      "On a triangle floor, a hero can rest low",
      "Not tried: a ball hero, a floor tilted by more than 5 degrees, and a convex hull hero on a floor other than a box.",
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
      "Une capsule peut encore s'enfoncer dans un sol plat en boîte : vu à partir de 4.5 m de demi-taille, et de 1.5 m pour un composé d'une seule capsule.",
      "`snapToGround: 0` ne protège pas ce composé : il s'enfonce dès 2.25 m.",
      "Avec `snapToGround: 0`, une capsule seule ne s'enfonce pas jusqu'à 50 m, mais s'enfonce à 200 m.",
      "Sur un sol composé, en maillage convexe ou en carte de hauteurs, un héros peut s'enfoncer ou passer à travers : une boîte à partir de 5 m de demi-taille, une capsule à partir de 10 m.",
      "Un héros en enveloppe convexe peut aussi passer à travers un grand sol en boîte (vu à partir de 50 m).",
      "Sur un sol en triangles, un héros peut reposer trop bas",
      "Non essayés : un héros en boule, un sol incliné de plus de 5 degrés, et un héros en enveloppe convexe sur un autre sol qu'une boîte.",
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
      expect(section.indexOf(climb), file).toBeGreaterThan(section.search(/5,?760/));
    }
  });

  it("says that a walking 3D hero can end behind a thin wall", () => {
    for (const [file, heading, before, sentence] of SAID_WALKING) {
      expect(sectionOf(file, heading), file).toContain(`${before} ${sentence}\n\n`);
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
