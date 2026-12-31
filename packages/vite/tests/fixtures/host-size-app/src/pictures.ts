/** Games whose pictures a test reads: an opaque canvas, a camera and one actor that moves. */
import { createEngine, type GwenEngine } from "@gwenjs/core";
import { defineActor, definePrefab, useTransform } from "@gwenjs/core/actor";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import * as glue from "@gwenjs/core/wasm/light/factory";
import {
  RENDERER_CONTRACT_VERSION,
  RenderHostPlugin,
  ScreenPlugin,
  useScreen,
  type SurfaceRendererService,
} from "@gwenjs/renderer-core";

/** What one game gives the reads of the test. */
interface Game {
  readonly engine: GwenEngine;
  readonly element: HTMLElement;
  readonly log: string[];
  hold(): void;
  look(): Shown;
}

async function open(
  id: string,
  options: { physicsHz?: number; targetFPS?: number; external?: boolean } = {},
): Promise<Game> {
  const element = document.body.appendChild(document.createElement("div"));
  element.style.cssText = "width:400px;height:200px";
  const canvas = document.createElement("canvas");
  canvas.style.width = canvas.style.height = "100%";
  // With no context nothing is drawn and the middle pixel reads 0: each test says so.
  const context = canvas.getContext("2d", { willReadFrequently: true });

  const engine = await createEngine({
    glue,
    physicsHz: options.physicsHz ?? 0,
    targetFPS: options.targetFPS ?? 0,
  });
  await engine.use(RenderHostPlugin({ container: element }));
  await engine.use(ScreenPlugin());

  const log: string[] = [];
  const write = (line: string): void => {
    if (log.at(-1) !== line) log.push(line);
  };
  /** The x of the actor after each of its two last steps. */
  const steps = { from: 20, to: 20 };
  const drawn = { views: 0, rect: 0, projection: 0, from: 20, to: 20 };
  const sample = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
  /** Set once the engine runs: the actor is spawned then. */
  const actor: { pose?: () => number | undefined } = {};

  const renderer: SurfaceRendererService = {
    name: id,
    contractVersion: RENDERER_CONTRACT_VERSION,
    kind: "surface",
    layers: { scene: { order: 0, coordinate: "world" } },
    getLayerElement: () => canvas,
    mount() {},
    unmount() {},
    resize(width, height, dpr) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      write(`resize ${width}`);
    },
    renderViews(views) {
      if (context === null) return;
      context.fillStyle = "#f00";
      context.fillRect(0, 0, canvas.width, canvas.height);
      const x = actor.pose?.();
      if (x !== undefined) {
        context.fillStyle = "#0f0";
        context.fillRect(Math.round(x), 0, 4, canvas.height);
      }
      const view = views[0];
      drawn.views = views.length;
      drawn.rect = view?.pixelRect.width ?? 0;
      // An orthographic projection at zoom 1 holds `2 / width`.
      drawn.projection = view ? Math.round(2 / (view.projectionMatrix[0] ?? 0)) : 0;
      drawn.from = steps.from;
      drawn.to = steps.to;
      write("render");
    },
  };
  engine.inject("layerManager").register(renderer);
  engine.inject("cameraManager").set("main", {
    viewportId: "main",
    active: true,
    priority: 0,
    worldTransform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
    projection: { type: "orthographic", zoom: 1, near: -1, far: 1 },
  });

  let screen: ReturnType<typeof useScreen> | undefined;
  const Screen = defineSystem(`pictures:${id}`, () => {
    screen = useScreen("main");
  });
  await engine.use(Screen());

  const Walker = defineActor(definePrefab([]), () => {
    const transform = useTransform();
    transform.setPosition(20, 0);
    onUpdate((dt) => {
      if (dt === 0) return;
      steps.from = steps.to;
      steps.to = transform.worldRaw.x;
      transform.translate(3, 0);
    });
    return {};
  });
  await engine.use(Walker._plugin);

  if (options.external === true) await engine.startExternal();
  else await engine.start();

  const transforms = engine.inject("transform:2d");
  const ref = transforms.track(Walker._plugin.spawn());
  actor.pose = () => (transforms.read(ref, sample) ? sample.x : undefined);

  return {
    engine,
    element,
    log,
    hold: () => void engine.time.holdSimulation("pictures"),
    look() {
      const { width, height } = canvas;
      const middle = context?.getImageData(0, height >> 1, width, 1).data;
      let bar = -1;
      for (let x = 0; x < width && bar < 0; x += 1) {
        if (middle?.[x * 4 + 1] === 255) bar = x;
      }
      return {
        canvas: width,
        alpha: middle?.[(width >> 1) * 4 + 3] ?? 0,
        screen: screen?.pixels.width ?? 0,
        bar,
        ...drawn,
      };
    },
  };
}

export function pictures(): NonNullable<typeof globalThis.__shown> {
  const games = new Map<string, Game>();
  return {
    async open(id, options) {
      games.set(id, await open(id, options));
    },
    run(steps) {
      // The message of a picture is read after the browser drew it.
      const { port1, port2 } = new MessageChannel();
      const shown: Array<Record<string, Shown>> = [];
      return new Promise((done, fail) => {
        port1.onmessage = () => {
          shown.push(Object.fromEntries([...games].map(([id, game]) => [id, game.look()])));
          if (shown.length < steps.length) return;
          port1.close();
          done(shown);
        };
        let at = 0;
        const next = async (): Promise<void> => {
          const step = steps[at];
          at += 1;
          if (at < steps.length) requestAnimationFrame(() => void next().catch(fail));
          for (const [id, width] of Object.entries(step?.widths ?? {})) {
            const game = games.get(id);
            if (game !== undefined) game.element.style.width = `${width}px`;
          }
          if (step?.advance !== undefined) await games.get(step.advance)?.engine.advance(1 / 60);
          port2.postMessage(0);
        };
        requestAnimationFrame(() => void next().catch(fail));
      });
    },
    hold: (id) => games.get(id)?.hold(),
    log: (id) => [...(games.get(id)?.log ?? [])],
    clear() {
      for (const game of games.values()) game.log.length = 0;
    },
  };
}
