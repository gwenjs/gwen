/**
 * @file useVeil: one full-screen colour node above the render host, for scene transitions
 * (fade to black, dim under a pause menu).
 *
 * Opt-in: no plugin of this package reaches this file, no service is provided, no hook is
 * installed until the first `useVeil()` of an engine. A game that does not import it carries
 * none of it.
 *
 * The fade runs on real time (`engine.time.realDeltaTime`): it progresses while the simulation is
 * held by a navigation or a modal overlay. Nothing runs per frame while no fade is live.
 *
 * Ownership: one veil per engine. The scope whose `useVeil()` result last called `show()` or
 * `fadeTo()` owns it. When that scope ends the veil is removed. One exception makes a cross-scene
 * fade work: when the owner ends during a navigation, the veil stays until the `navigation` hold
 * is released, so the entered scene can take it (`fadeTo(0, s)` in its `onEnter`). Not taken: removed
 * on the first tick without that hold, or at once when the navigation fails (`scene:error`).
 *
 * @example
 * ```ts
 * defineScene("Level", () => {
 *   const veil = useVeil();
 *   onEnter(() => void veil.fadeTo(0, 0.25));
 *   onExit(() => {
 *     veil.show({ opacity: 0 });
 *     return veil.fadeTo(1, 0.25);
 *   });
 * });
 * ```
 */

import { useEngine } from "#gwen/core";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";

/** Options of {@link SceneVeil.show}. */
export interface SceneVeilOptions {
  /** Any CSS colour. Default: the last colour, black at first. */
  readonly color?: string;
  /** 0 to 1. Default: the current opacity, 1 when the veil was not shown. */
  readonly opacity?: number;
  /** `false` lets pointer events through the veil. Default `true`. */
  readonly blockInput?: boolean;
}

/** What `useVeil()` returns. It uses no type of this package. */
export interface SceneVeil {
  /** Opacity now, 0 when the veil is not shown. */
  readonly opacity: number;
  /** True while the node is in the document. */
  readonly visible: boolean;
  /** Show the veil now. Stops a live fade. */
  show(options?: SceneVeilOptions): void;
  /**
   * Move the opacity to `opacity` in `seconds` of real time. Shows the veil when needed.
   * Resolves when the target is reached, or when another call replaces this fade.
   * A fade that ends at 0 removes the veil.
   */
  fadeTo(opacity: number, seconds: number): Promise<void>;
  /** Remove the veil now. Stops a live fade. */
  hide(): void;
}

interface Fade {
  readonly from: number;
  readonly to: number;
  readonly seconds: number;
  elapsed: number;
  readonly resolve: () => void;
}

/** The veil of one engine, shared by every `useVeil()` of that engine. */
interface EngineVeil {
  opacity(): number;
  visible(): boolean;
  show(scope: IGwenScope | null, options: SceneVeilOptions): void;
  fadeTo(scope: IGwenScope | null, target: number, seconds: number): Promise<void>;
  /** `scope` ended. */
  release(scope: IGwenScope): void;
  remove(): void;
}

type VeilEngine = ReturnType<typeof useEngine>;

const veils = new WeakMap<VeilEngine, EngineVeil>();
const clamp01 = (n: number): number => (n > 1 ? 1 : n > 0 ? n : 0);

function createVeil(engine: VeilEngine): EngineVeil {
  let node: HTMLElement | undefined;
  let opacity = 0;
  let color = "#000";
  let fade: Fade | null = null;
  let owner: IGwenScope | null = null;
  /** The owner ended during a navigation: remove when the hold ends unless a scope takes the veil. */
  let orphan = false;
  let untick: (() => void) | undefined;

  const write = (): void => {
    if (node !== undefined) node.style.opacity = String(opacity);
  };
  /** The tick hook lives while a fade runs or an orphan waits, never longer. */
  const syncTick = (): void => {
    if (fade !== null || orphan) {
      untick ??= engine.hooks.hook("engine:tick", tick);
    } else {
      untick?.();
      untick = undefined;
    }
  };
  const endFade = (): void => {
    const live = fade;
    fade = null;
    live?.resolve();
  };
  const remove = (): void => {
    endFade();
    node?.remove();
    node = undefined;
    opacity = 0;
    orphan = false;
    owner = null;
    syncTick();
  };
  /** `scope` takes the veil. No scope (`engine.run` outside any scope): the owner does not change. */
  const take = (scope: IGwenScope | null): void => {
    orphan = false;
    if (scope !== null) owner = scope;
  };
  /** The root of the render host: the veil sits in it, above the layers. */
  const root = (): HTMLElement | undefined =>
    engine.tryInject("layerManager")?.root ??
    (typeof document === "undefined" ? undefined : document.body);
  const ensureNode = (blockInput: boolean | undefined): void => {
    if (node === undefined) {
      const parent = root();
      if (parent === undefined) return;
      node = parent.ownerDocument.createElement("div");
      node.setAttribute("data-gwen-veil", "");
      node.setAttribute("aria-hidden", "true");
      node.style.position = "absolute";
      node.style.inset = "0";
      node.style.zIndex = "2147483647";
      node.style.pointerEvents = "auto";
      parent.appendChild(node);
    }
    if (blockInput !== undefined) node.style.pointerEvents = blockInput ? "auto" : "none";
    node.style.backgroundColor = color;
  };
  function tick(): void {
    if (orphan && !engine.time.simulationHoldReasons.includes("navigation")) {
      remove();
      return;
    }
    const live = fade;
    if (live === null) return;
    live.elapsed += engine.time.realDeltaTime;
    // 1e-9: fifteen frames of 1/60 s must end a 0.25 s fade, whatever the float sum says.
    const t = live.seconds <= 0 ? 1 : clamp01((live.elapsed + 1e-9) / live.seconds);
    opacity = t === 1 ? live.to : live.from + (live.to - live.from) * t;
    write();
    if (t < 1) return;
    fade = null;
    if (live.to === 0) remove();
    else syncTick();
    live.resolve();
  }
  // Fired once per failed navigation, never per frame.
  engine.hooks.hook("scene:error", () => {
    if (orphan) remove();
  });
  engine.hooks.hook("engine:stop", remove);

  return {
    opacity: () => opacity,
    visible: () => node !== undefined,
    show(scope, options) {
      endFade();
      take(scope);
      if (options.color !== undefined) color = options.color;
      opacity = clamp01(options.opacity ?? (node === undefined ? 1 : opacity));
      ensureNode(options.blockInput ?? (node === undefined ? true : undefined));
      write();
      syncTick();
    },
    fadeTo(scope, target, seconds) {
      endFade();
      take(scope);
      ensureNode(node === undefined ? true : undefined);
      write();
      return new Promise<void>((resolve) => {
        fade = { from: opacity, to: clamp01(target), seconds, elapsed: 0, resolve };
        syncTick();
      });
    },
    release(scope) {
      if (owner !== scope) return;
      if (engine.time.simulationHoldReasons.includes("navigation")) {
        orphan = true;
        syncTick();
      } else {
        remove();
      }
    },
    remove,
  };
}

/**
 * The veil of the current engine, for the calling scope (scene, actor, system, plugin).
 * Created at the first call. Keep the result: its methods work later, in any callback.
 * @throws {GwenContextError} outside an engine context.
 */
export function useVeil(): SceneVeil {
  const engine = useEngine("useVeil");
  let veil = veils.get(engine);
  if (veil === undefined) veils.set(engine, (veil = createVeil(engine)));
  const shared = veil;
  const scope = getCurrentScope();
  scope?.onCleanup(() => shared.release(scope));
  return {
    get opacity() {
      return shared.opacity();
    },
    get visible() {
      return shared.visible();
    },
    show: (options = {}) => shared.show(scope, options),
    fadeTo: (target, seconds) => shared.fadeTo(scope, target, seconds),
    hide: shared.remove,
  };
}
