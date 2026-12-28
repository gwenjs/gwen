/** @file `onMeet` of the 3D character: how its controller is asked, and how its list reads. */
import { createMeets, getColliderGroup, type Contact3D } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";

import { liveWasmBridge } from "../internal/unchecked";
import type { PluginContext } from "../plugin/plugin-context";
import { callPhysics3DExport } from "../plugin/wasm-errors";

const NONE = 0xffff_ffff;
/** The bytes of one entry: slot, collider id, own id, normal x, y, z, `touched`. */
const ENTRY = 28;

/** The engine a group is read from: this package names no type of core. */
type Engine = Parameters<typeof getColliderGroup>[0];

const idOf = (word: number): number | undefined => (word === NONE ? undefined : word);

/** A new object, so a callback can keep it. Read from the entry at `base`. */
function contactOf(engine: Engine, view: DataView, base: number, other: EntityId): Contact3D {
  const otherCollider = idOf(view.getUint32(base + 4, true));
  return {
    self: idOf(view.getUint32(base + 8, true)),
    otherCollider,
    normalX: view.getFloat32(base + 12, true),
    normalY: view.getFloat32(base + 16, true),
    normalZ: view.getFloat32(base + 20, true),
    otherGroup: getColliderGroup(engine, other, otherCollider),
  };
}

/** The meetings of the hero in `slot`, and the read of its list. */
export function createCharacterMeets(ctx: PluginContext, engine: Engine, slot: number) {
  const meets = createMeets(ctx, ENTRY, contactOf);
  // The registration of the controller that was asked: a new controller has another one.
  let asked: object | undefined;
  let view: DataView | undefined;
  return {
    add: meets.add,
    forget: meets.forget,
    /** Before a move: asks that controller for its list, once. False: nothing to hear. */
    ask(registration: object | undefined): boolean {
      if (registration === undefined || !meets.listening) return false;
      if (registration !== asked) {
        callPhysics3DExport(ctx, "physics3d_character_listen", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_character_listen(slot, true),
        );
        asked = registration;
      }
      return true;
    },
    /** After that move, before any other one: reads the list it wrote, then calls. */
    hear(): void {
      const buffer = ctx.bridgeRuntime?.memory?.buffer;
      if (buffer === undefined) return;
      if (view?.buffer !== buffer) view = new DataView(buffer);
      // A count, then the entries.
      const at = liveWasmBridge(ctx.wasmBridge).physics3d_get_character_meets_ptr() >>> 0;
      meets.hear(engine, view, at + 4, view.getUint32(at, true));
    },
  };
}
