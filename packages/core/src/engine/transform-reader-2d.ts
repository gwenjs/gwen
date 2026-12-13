/**
 * The engine-owned `transform:2d` reader. Refs are opaque and per engine. `read` allocates
 * nothing and makes no WASM call: it reads the history views of the fixed-step state.
 * @internal
 */

import type { Hookable } from "hookable";
import type {
  EntityId,
  TransformReader2D,
  TransformRef2D,
  TransformSample2D,
} from "@gwenjs/schema";
import { entityGeneration, entityIndex } from "../types/entity";
import { GwenTransformRefError } from "../core/error-classes/transform.js";
import type { FixedStepState } from "./fixed-display.js";
import type { GwenRuntimeHooks } from "./runtime-hooks.js";
import { readRenderPose2D } from "./transform-pair.js";

/** Collaborators of one engine's reader. */
export interface TransformReader2DDeps {
  readonly hooks: Hookable<GwenRuntimeHooks>;
  /** The loop's fixed-step state: the history views and the frame. */
  readonly fixed: FixedStepState;
  readonly isAlive: (id: EntityId) => boolean;
  readonly isStopped: () => boolean;
  /** True when the Rust 2D store holds a node at `slot`. */
  readonly hasNode: (slot: number) => boolean;
}

// `TransformRef2D` carries a brand symbol that the schema does not export. `keyof` names it
// without a cast, and `declare` emits no field.
declare const brand: keyof TransformRef2D;

/**
 * One tracked slot. `live` drops to false on `release` and on `entity:destroy`. A released pooled
 * actor is dormant, not dead: `live` stays true and the reader keeps the dormancy apart.
 */
class Ref implements TransformRef2D {
  declare readonly [brand]: true;
  live = true;

  constructor(
    readonly owner: TransformReader2DImpl,
    readonly slot: number,
    readonly generation: number,
  ) {}
}

/**
 * Provided under `transform:2d` by every core engine.
 *
 * `track` at `physicsHz: 0` asks the loop for a per-frame history commit. The views appear on
 * the next frame, so a ref reads false until then. With no ref tracked there is no commit and
 * no buffer.
 */
export class TransformReader2DImpl implements TransformReader2D {
  private readonly _bySlot = new Map<number, Ref[]>();
  private readonly _pose: TransformSample2D = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
  /**
   * Per slot: the generation plus one of the dormant entity, 0 for none. A slot that is freed and
   * reused has another generation, so it never reads as dormant. Grows on the first dormant
   * entity of a slot, then a release and an acquire allocate nothing.
   */
  private _dormant = new Uint32Array(0);
  private _listening = false;

  constructor(private readonly deps: TransformReader2DDeps) {}

  track(entity: EntityId): TransformRef2D {
    const slot = entityIndex(entity);
    if (this.deps.isStopped()) throw new GwenTransformRefError("engine-stopped");
    if (!this.deps.isAlive(entity)) throw new GwenTransformRefError("dead-entity");
    this._listen();
    this.deps.fixed.historyWanted = true;
    const ref = new Ref(this, slot, entityGeneration(entity));
    const refs = this._bySlot.get(slot);
    if (refs === undefined) this._bySlot.set(slot, [ref]);
    else refs.push(ref);
    return ref;
  }

  release(ref: TransformRef2D): void {
    if (!(ref instanceof Ref) || ref.owner !== this || !ref.live) return;
    ref.live = false;
    const refs = this._bySlot.get(ref.slot);
    if (refs === undefined) return;
    const index = refs.indexOf(ref);
    if (index >= 0) refs.splice(index, 1);
    if (refs.length === 0) this._bySlot.delete(ref.slot);
  }

  has(entity: EntityId): boolean {
    const slot = entityIndex(entity);
    if (this.deps.isStopped()) return false;
    if (!this.deps.isAlive(entity)) return false;
    if (this._isDormant(slot, entityGeneration(entity))) return false;
    return this.deps.hasNode(slot);
  }

  /**
   * Marks a pooled actor dormant on release and awake on acquire. A dormant entity has no node
   * for `has` and its refs read false until it is awake again.
   * @internal
   */
  setDormant(entity: EntityId, dormant: boolean): void {
    const slot = entityIndex(entity);
    if (slot >= this._dormant.length) {
      if (!dormant) return;
      const grown = new Uint32Array(Math.max(slot + 1, this._dormant.length * 2));
      grown.set(this._dormant);
      this._dormant = grown;
    }
    this._dormant[slot] = dormant ? entityGeneration(entity) + 1 : 0;
  }

  read(ref: TransformRef2D, out: TransformSample2D): boolean {
    if (!(ref instanceof Ref) || ref.owner !== this)
      throw new GwenTransformRefError("foreign-engine");
    if (!ref.live || this._isDormant(ref.slot, ref.generation)) return false;
    const history = this.deps.fixed.history;
    if (history === null) return false;
    return readRenderPose2D(history.pair, ref.slot, this.deps.fixed.frame, out);
  }

  /**
   * The published pose of `slot` while rendering, for `useTransform().world`. No ref and no
   * `track`: `undefined` at `physicsHz: 0`, where the pair is not published. The returned
   * sample is reused by the next call.
   * @internal
   */
  renderedPose(slot: number): TransformSample2D | undefined {
    const frame = this.deps.fixed.frame;
    if (!frame.rendering) return undefined;
    const pair = frame.transforms2D;
    if (pair === null) return undefined;
    return readRenderPose2D(pair, slot, frame, this._pose) ? this._pose : undefined;
  }

  private _isDormant(slot: number, generation: number): boolean {
    return this._dormant[slot] === generation + 1;
  }

  /** One `entity:destroy` listener, installed on the first `track`. */
  private _listen(): void {
    if (this._listening) return;
    this._listening = true;
    this.deps.hooks.hook("entity:destroy", (id) => {
      const slot = entityIndex(id);
      const refs = this._bySlot.get(slot);
      if (refs === undefined) return;
      for (const ref of refs) ref.live = false;
      this._bySlot.delete(slot);
    });
  }
}
