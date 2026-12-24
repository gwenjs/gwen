import { expectTypeOf } from "vitest";
import type { EntityId } from "@gwenjs/schema";

import { defineActor, definePrefab, useActorLookup } from "../../src/actor/index";
import type { ActorDefinition } from "../../src/actor/index";

const prefab = definePrefab([]);
const Enemy = defineActor(prefab, (props: { hp: number }) => ({ hit: () => props.hp }));
const Boss = defineActor(prefab, () => ({ hit: (): number => 1, phase: 1 }));
const Mute = defineActor(prefab, () => {});

type EnemyApi = { hit: () => number };

declare const id: EntityId;
declare const list: ActorDefinition<{ hp: number }, EnemyApi>[];

expectTypeOf(useActorLookup(Enemy).get(id)).toEqualTypeOf<EnemyApi | undefined>();
expectTypeOf(useActorLookup(Enemy).has(id)).toEqualTypeOf<boolean>();
expectTypeOf(useActorLookup([Enemy, Boss]).get(id)).toEqualTypeOf<
  EnemyApi | { hit: () => number; phase: number } | undefined
>();
expectTypeOf(useActorLookup(list).get(id)).toEqualTypeOf<EnemyApi | undefined>();
expectTypeOf(useActorLookup([]).get(id)).toEqualTypeOf<undefined>();
expectTypeOf(useActorLookup(Mute).get(id)).toEqualTypeOf<void | undefined>();

export function findIn<P, A>(def: ActorDefinition<P, A>): A | undefined {
  return useActorLookup(def).get(id);
}
