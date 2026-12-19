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

/**
 * The state of one engine's veil. A class on purpose: its steps are called as members
 * (`this.remove()`), never by a local name. A minified bundle gives a local function the short
 * name of an import (`useService` as `m`), and the feature scan of `@gwenjs/vite` follows calls by
 * name, not by scope: it would read that local as `useService()` with a key it cannot read and
 * keep every scene feature in the build.
 */
class Veil implements EngineVeil {
  private node: HTMLElement | undefined;
  private level = 0;
  private color = "#000";
  private fade: Fade | null = null;
  private owner: IGwenScope | null = null;
  /** The owner ended during a navigation: remove when the hold ends unless a scope takes the veil. */
  private orphan = false;
  private untick: (() => void) | undefined;
  private readonly onTick = (): void => this.step();

  constructor(private readonly engine: VeilEngine) {
    // Fired once per failed navigation, never per frame.
    engine.hooks.hook("scene:error", () => {
      if (this.orphan) this.remove();
    });
    engine.hooks.hook("engine:stop", () => this.remove());
  }

  opacity(): number {
    return this.level;
  }

  visible(): boolean {
    return this.node !== undefined;
  }

  show(scope: IGwenScope | null, options: SceneVeilOptions): void {
    this.endFade();
    this.take(scope);
    if (options.color !== undefined) this.color = options.color;
    this.level = clamp01(options.opacity ?? (this.node === undefined ? 1 : this.level));
    this.ensureNode(options.blockInput ?? (this.node === undefined ? true : undefined));
    this.write();
    this.syncTick();
  }

  fadeTo(scope: IGwenScope | null, target: number, seconds: number): Promise<void> {
    this.endFade();
    this.take(scope);
    this.ensureNode(this.node === undefined ? true : undefined);
    this.write();
    return new Promise<void>((resolve) => {
      this.fade = { from: this.level, to: clamp01(target), seconds, elapsed: 0, resolve };
      this.syncTick();
    });
  }

  release(scope: IGwenScope): void {
    if (this.owner !== scope) return;
    if (this.engine.time.simulationHoldReasons.includes("navigation")) {
      this.orphan = true;
      this.syncTick();
    } else {
      this.remove();
    }
  }

  remove(): void {
    this.endFade();
    this.node?.remove();
    this.node = undefined;
    this.level = 0;
    this.orphan = false;
    this.owner = null;
    this.syncTick();
  }

  private write(): void {
    if (this.node !== undefined) this.node.style.opacity = String(this.level);
  }

  /** The tick hook lives while a fade runs or an orphan waits, never longer. */
  private syncTick(): void {
    if (this.fade !== null || this.orphan) {
      this.untick ??= this.engine.hooks.hook("engine:tick", this.onTick);
    } else {
      this.untick?.();
      this.untick = undefined;
    }
  }

  private endFade(): void {
    const live = this.fade;
    this.fade = null;
    live?.resolve();
  }

  /** `scope` takes the veil. No scope (`engine.run` outside any scope): the owner does not change. */
  private take(scope: IGwenScope | null): void {
    this.orphan = false;
    if (scope !== null) this.owner = scope;
  }

  /** The root of the render host: the veil sits in it, above the layers. */
  private root(): HTMLElement | undefined {
    return (
      this.engine.tryInject("layerManager")?.root ??
      (typeof document === "undefined" ? undefined : document.body)
    );
  }

  private ensureNode(blockInput: boolean | undefined): void {
    if (this.node === undefined) {
      const parent = this.root();
      if (parent === undefined) return;
      const node = parent.ownerDocument.createElement("div");
      node.setAttribute("data-gwen-veil", "");
      node.setAttribute("aria-hidden", "true");
      node.style.position = "absolute";
      node.style.inset = "0";
      node.style.zIndex = "2147483647";
      node.style.pointerEvents = "auto";
      parent.appendChild(node);
      this.node = node;
    }
    if (blockInput !== undefined) this.node.style.pointerEvents = blockInput ? "auto" : "none";
    this.node.style.backgroundColor = this.color;
  }

  private step(): void {
    if (this.orphan && !this.engine.time.simulationHoldReasons.includes("navigation")) {
      this.remove();
      return;
    }
    const live = this.fade;
    if (live === null) return;
    live.elapsed += this.engine.time.realDeltaTime;
    // 1e-9: fifteen frames of 1/60 s must end a 0.25 s fade, whatever the float sum says.
    const t = live.seconds <= 0 ? 1 : clamp01((live.elapsed + 1e-9) / live.seconds);
    this.level = t === 1 ? live.to : live.from + (live.to - live.from) * t;
    this.write();
    if (t < 1) return;
    this.fade = null;
    if (live.to === 0) this.remove();
    else this.syncTick();
    live.resolve();
  }
}

/**
 * The veil of the current engine, for the calling scope (scene, actor, system, plugin).
 * Created at the first call. Keep the result: its methods work later, in any callback.
 * @throws {GwenContextError} outside an engine context.
 */
export function useVeil(): SceneVeil {
  const engine = useEngine("useVeil");
  let veil = veils.get(engine);
  if (veil === undefined) veils.set(engine, (veil = new Veil(engine)));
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
    hide: () => shared.remove(),
  };
}
