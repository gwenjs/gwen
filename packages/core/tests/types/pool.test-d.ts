import { expectTypeOf } from "vitest";
import type { SpawnPlace } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { defineActor } from "../../src/actor/runtime/define-actor";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";

const Position = defineComponent({
  name: "Position",
  schema: { x: Types.f32 },
});

const prefab = definePrefab([{ def: Position, defaults: { x: 0 } }]);

const withProps = defineActor(prefab, (props: { hp: number }) => ({ hp: props.hp }));
const bare = defineActor(prefab, () => ({ ok: true }));

const propsPool = useActorPool(defineActorPool(withProps, { size: 2 }));
const barePool = useActorPool(defineActorPool(bare, { size: 2 }));

// `acquire` takes the props, then an optional place, as `spawn` does.
expectTypeOf(propsPool.acquire).parameters.toEqualTypeOf<
  [props: { hp: number }, place?: SpawnPlace]
>();
expectTypeOf(barePool.acquire).parameters.toEqualTypeOf<[place?: SpawnPlace]>();

propsPool.acquire({ hp: 1 });
// @ts-expect-error props are required
propsPool.acquire();

barePool.acquire();
// @ts-expect-error no-props pool takes no argument
barePool.acquire({ hp: 1 });
