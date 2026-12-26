---
title: Contrôleur de personnage
description: Un personnage 3D qui franchit pentes, marches et plateformes mobiles avec useCharacterController.
---

# Contrôleur de personnage

**Paquet :** `@gwenjs/physics3d`. En 3D seulement pour l'instant.

`useCharacterController(opts?: CharacterControllerOpts): UseCharacterControllerHandle`

C'est le corps de l'acteur : un corps cinématique que seul `move()` pilote. Appelez-le dans `defineActor()`, avec un collider avant ou après. Avec `useKinematicBody()` ou un autre composable de corps dans le même acteur, il lève `PHYSICS3D:BODY_ALREADY_EXISTS`.

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useCapsuleCollider, useCharacterController } from "@gwenjs/physics3d";

declare const jump: { readonly pressed: boolean };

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
    velocity.y = hero.grounded ? (jump.pressed ? 6 : 0) : velocity.y - 20 * dt;
    hero.move(velocity, dt);
  });
});
```

`move(velocity, dt)` déplace le corps de `velocity * dt`, arrêté et dévié par ce qu'il touche. Le corps y est après le pas physique suivant. La gravité et le saut sont à votre charge.

## Options

Toutes sont facultatives. Les longueurs sont en mètres.

- `stepHeight` (0.35) : la plus haute marche franchie. `0` n'en franchit aucune.
- `slopeLimit` (45) : le sol le plus raide sur lequel il marche, en degrés.
- `skinWidth` (0.02) : l'écart gardé avec ce qu'il touche.
- `snapToGround` (0.2) : jusqu'où il reste collé au sol vers le bas, pour ne pas décoller en descendant une pente. `0` le désactive.
- `slideOnSteepSlopes` (true) : glisser le long d'une pente raide au lieu de s'y arrêter.
- `applyImpulsesToDynamic` (true) : pousser les corps dynamiques rencontrés.

## Au sol

- `grounded` : `true` sur un sol pas plus raide que `slopeLimit`. Jamais `true` après un déplacement avec `velocity.y > 0`.
- `groundNormal` : la normale de ce sol, sinon `null`.
- `groundEntity` : l'entité de ce sol, sinon `null`. Un collider sans entité donne `null`.

Les trois décrivent la fin du dernier `move()`. Ils valent `false` et `null` avant le premier, puis de nouveau après une désactivation, un retour au pool ou un remplacement à chaud. Tant que l'acteur n'a pas de corps actif, `move()` ne fait rien. Après le démontage du plugin, il lève `PHYSICS3D:NOT_INITIALIZED`. Un monde contient 32 contrôleurs de personnage. L'apparition du 33e lève `PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED`.

## Pentes, marches, plateformes, poussée

- Une pente jusqu'à `slopeLimit` se monte et se descend. Une pente plus raide arrête le personnage, et `grounded` y vaut `false`. Une marche jusqu'à `stepHeight` est franchie.
- Créez une plateforme mobile avec `useKinematicBody()` et pilotez-la avec `setVelocity`. Un personnage debout dessus se déplace avec elle.
- Le personnage pousse les corps dynamiques qu'il rencontre. `applyImpulsesToDynamic: false` le désactive.

## Ce qu'il ne fait pas

Ni gravité, ni saut, ni entrées : la vitesse est la vôtre. Il ne fait pas tourner l'acteur. Il n'a pas de plateformes à sens unique, et pas encore de 2D.
