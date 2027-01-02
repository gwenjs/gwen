/** Runs `backdropPage` in a real engine, over a `#gwen/backdrop` that records. */
import { setImmediate } from "node:timers/promises";
import { expect, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { startScenes } from "@gwenjs/core/testing";
import { getCurrentScope } from "@gwenjs/kit";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import {
  CoreErrorCodes,
  type BackdropEntry,
  type SceneryLook,
  type TilesLook,
  type ViewportRegion,
  type VisualEntry,
} from "@gwenjs/schema";
import { defineScene } from "#gwen/scene";

/** What the page answers to a step. */
export type Answer = boolean | "no-visual" | "development";

declare global {
  var __gwenBackdrop: ((step: string, phase?: number) => Promise<Answer>) | undefined;
  var __gwenBackdropError: ((end?: boolean) => readonly string[]) | undefined;
}

export interface Game {
  readonly show: (step: string, phase?: number) => Promise<Answer>;
  /** What `checkBackdrop` reads of the errors. `end`: its read after the last step. */
  readonly error: (end?: boolean) => readonly string[] | undefined;
  /** Runs `seen` each time a map leaves. */
  readonly onLeave: (seen: () => void) => void;
  /** An `error` event of `engine.errors`. */
  readonly tell: (message: string, error?: Error) => void;
  /** The looks of the backdrops that are still there. */
  readonly live: () => readonly TilesLook[];
  /** Every look asked, also of a backdrop that left. */
  readonly asked: readonly TilesLook[];
  /** The looks of the sceneries that are still there. */
  readonly sceneries: () => readonly SceneryLook[];
  readonly camera: (id?: string) => unknown;
  /** The viewports of the game, and their regions. */
  readonly views: () => readonly (readonly [string, ViewportRegion])[];
  /** Gives the viewport "main" another region. */
  readonly resize: (region: ViewportRegion) => void;
  /** Gives the viewport "main" another name. */
  readonly rename: (id: string) => void;
  /** Runs `seen` at each `useBox`. */
  readonly onBox: (seen: () => void) => void;
  /** Another writer moves the camera of "main". */
  readonly move: () => void;
  /** One step of the game. No display frame is drawn. */
  readonly step: () => Promise<void>;
  /** The game leaves the scene of the page for another one. */
  readonly leave: () => Promise<void>;
  /** The display frames that are asked for, and those they ask for. */
  readonly draw: () => Promise<void>;
}

/** `backdropPage` as plain JavaScript can call it: with no `visual` too. */
interface Loaded {
  readonly backdropPage?: (backdrop: BackdropEntry, visual?: VisualEntry) => () => void;
}

export async function onBackdropPage(
  body: (game: Game) => Promise<void>,
  { noVisual = false }: { readonly noVisual?: boolean } = {},
): Promise<void> {
  const file = "../src/backdrop-page.js";
  // `{}` when the page is absent: the test then fails on its assertion.
  const page: Loaded = await import(/* @vite-ignore */ file).catch(() => ({}));
  expect(page.backdropPage, "backdropPage is exported").toBeDefined();
  if (!page.backdropPage) return;

  const frames: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => frames.push(next));
  vi.stubGlobal("__gwenBackdrop", undefined);
  vi.stubGlobal("__gwenBackdropError", undefined);
  const live = new Set<{ readonly look: TilesLook }>();
  const asked: TilesLook[] = [];
  const pictures = new Set<{ readonly look: SceneryLook }>();
  let gone: (() => void) | undefined;
  const backdrop: BackdropEntry = {
    useTiles(look) {
      const made = { look };
      live.add(made);
      asked.push(look);
      getCurrentScope()?.onCleanup(() => {
        live.delete(made);
        gone?.();
      });
      return { set: () => {} };
    },
    useScenery(look) {
      const made = { look };
      pictures.add(made);
      getCurrentScope()?.onCleanup(() => pictures.delete(made));
      return { set: () => {} };
    },
  };
  // No test here reads the looks.
  let boxed: (() => void) | undefined;
  const visual: VisualEntry = {
    useBox: () => {
      boxed?.();
      return { set: () => {} };
    },
    useImage: () => ({ set: () => {} }),
    preloadImage: () => Promise.resolve(),
  };
  const engine = await createEngine({ maxEntities: 64 });
  try {
    await engine.use(RenderHostPlugin());
    const Main = defineScene(
      "backdrop-main",
      page.backdropPage(backdrop, noVisual ? undefined : visual),
    );
    const Other = defineScene("backdrop-other", () => {});
    await startScenes(
      engine,
      (registry) => {
        registry.register(Main);
        registry.register(Other);
      },
      Main.sceneName,
    );
    const show = globalThis.__gwenBackdrop;
    expect(show, "the page takes steps").toBeDefined();
    if (!show) return;
    const cameras = engine.inject("cameraManager");
    const viewports = engine.inject("viewportManager");
    await body({
      show,
      error: (end) => globalThis.__gwenBackdropError?.(end),
      onLeave: (seen) => {
        gone = seen;
      },
      tell: (message, error) =>
        engine.errors.emit({
          level: "error",
          code: CoreErrorCodes.PLUGIN_SETUP_ERROR,
          message,
          error,
        }),
      views: () => [...viewports.getAll()].map(([id, { region }]) => [id, region] as const),
      resize: (region) => viewports.set("main", region),
      onBox: (seen) => {
        boxed = seen;
      },
      live: () => [...live].map(({ look }) => look),
      asked,
      sceneries: () => [...pictures].map(({ look }) => look),
      rename: (id) => {
        const region = viewports.get("main")?.region;
        if (!region) return;
        viewports.remove("main");
        viewports.set(id, region);
      },
      camera: (id = "main") => {
        const state = cameras.get(id);
        if (state?.projection.type !== "orthographic") return state;
        const { position, rotation } = state.worldTransform;
        const { zoom } = state.projection;
        return { x: position.x, y: position.y, zoom, turn: rotation.z };
      },
      move: () => {
        const state = cameras.get("main");
        if (!state) return;
        const position = { x: 7, y: 7, z: 0 };
        cameras.set("main", { ...state, worldTransform: { ...state.worldTransform, position } });
      },
      async step() {
        await setImmediate();
        await engine.advance(1 / 60);
        await setImmediate();
      },
      async leave() {
        const left = engine.inject("scenes").replace(Other.sceneName);
        await engine.advance(1 / 60);
        await left;
      },
      async draw() {
        for (let round = 0; round < 4; round++) {
          for (const frame of frames.splice(0)) frame();
          await setImmediate();
        }
      },
    });
  } finally {
    await engine.stop();
    vi.unstubAllGlobals();
  }
}

/** Shows `step` to its end: two steps of the game, then a drawn frame. */
export async function shown(game: Game, step: string, phase?: number): Promise<Answer> {
  const answer = game.show(step, phase);
  await game.step();
  await game.step();
  await game.draw();
  return answer;
}
