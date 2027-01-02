/**
 * A small renderer of `#gwen/backdrop` on a canvas: the maps of tiles and the scenery. It computes
 * its own places. `?fault=` plants one fault in it.
 */
import { isEntityDormant, useEngine } from "@gwenjs/core";
import { useEntityId, useTransform } from "@gwenjs/core/actor";
import { getCurrentScope } from "@gwenjs/kit";
import { readCameraPose, useOwnerVisibility } from "@gwenjs/renderer-core";
import type { BackdropEntry, SceneryLook, TilesLook } from "@gwenjs/schema";

const fault = new URLSearchParams(location.search).get("fault");

const screen = document.body.appendChild(document.createElement("canvas"));
screen.style.cssText = "position:fixed;left:0;top:0";
document.body.style.cssText = "margin:0;background:#000";
interface Layer {
  readonly look: TilesLook | SceneryLook;
  readonly image: HTMLImageElement;
  readonly since: number;
  /** "follow": the transform of the actor that made it. */
  readonly pose: ReturnType<typeof useTransform> | undefined;
  /** Whether the life of its owner takes it off the screen. */
  readonly hidden: () => boolean;
}

const layers = new Set<Layer>();
let engine: ReturnType<typeof useEngine> | undefined;

/** "unrounded": a line is left between two pixels. */
const line = fault === "unrounded" ? (exact: number) => exact : Math.round;

/** Draws the tiles of a map. (0, 0) of the world is at `x`, `y` of the context. */
function paintTiles(
  context: CanvasRenderingContext2D,
  look: TilesLook,
  image: HTMLImageElement,
  x: number,
  y: number,
  scale: number,
): void {
  const { grid, at = [0, 0] } = look;
  const { mapWidthTiles: columns, mapHeightTiles: rows, tileSizePx: size = 16 } = grid;
  const over = fault === "overlap" ? 1 : 0;
  const beside = fault === "neighbour" ? 1 : 0;
  // "plain": each tile is drawn from its bottom right quarter alone.
  const cut = fault === "plain" ? size / 2 : 0;
  context.imageSmoothingEnabled = false;
  // "cut": a map stops after 128 columns.
  const drawn = fault === "cut" ? Math.min(columns, 128) : columns;
  for (let row = 0; row < rows; row += 1) {
    const read = fault === "flipped" ? rows - 1 - row : row;
    const top = line(y + (at[1] + row * size) * scale);
    const bottom = line(y + (at[1] + (row + 1) * size) * scale);
    for (let column = 0; column < drawn; column += 1) {
      // "filled": a tile in every hole.
      const number = grid.tiles[read * columns + column] || (fault === "filled" ? 1 : 0);
      if (number === 0) continue;
      const tile = fault === "off-by-one" ? number % 8 : number - 1;
      const left = line(x + (at[0] + column * size) * scale);
      const right = line(x + (at[0] + (column + 1) * size) * scale);
      context.drawImage(
        image,
        (tile % 4) * size + beside + cut,
        Math.floor(tile / 4) * size + cut,
        size - cut,
        size - cut,
        left - over,
        top - over,
        right - left + over,
        bottom - top + over,
      );
    }
  }
}

/** Draws a picture of the scenery, and its copies that are on the canvas. */
function paintScenery(
  context: CanvasRenderingContext2D,
  look: SceneryLook,
  image: HTMLImageElement,
  x: number,
  y: number,
  scale: number,
): void {
  // "repeat-always": each picture repeats on both axes.
  const repeat = fault === "repeat-always" ? "both" : look.repeat;
  const [atX, atY] = look.at ?? [0, 0];
  const [left, top] = [x + atX * scale, y + atY * scale];
  const [width, height] = [image.naturalWidth * scale, image.naturalHeight * scale];
  /** The first and the last copy of an axis. */
  const copies = (start: number, side: number, pixels: number, repeats: boolean) => {
    if (!repeats) return [0, 0] as const;
    // "repeat-ends": no copy beyond 100 on each side.
    const end = fault === "repeat-ends" ? 100 : Number.POSITIVE_INFINITY;
    const first = Math.max(-end, Math.floor(-start / side));
    return [first, Math.min(end, Math.floor((pixels - start) / side))] as const;
  };
  const across = repeat === "x" || repeat === "both";
  const down = repeat === "y" || repeat === "both";
  const [firstColumn, lastColumn] = copies(left, width, context.canvas.width, across);
  const [firstRow, lastRow] = copies(top, height, context.canvas.height, down);
  context.imageSmoothingEnabled = false;
  for (let row = firstRow; row <= lastRow; row += 1) {
    for (let column = firstColumn; column <= lastColumn; column += 1) {
      const from = [line(left + column * width), line(top + row * height)] as const;
      const to = [line(left + (column + 1) * width), line(top + (row + 1) * height)] as const;
      context.drawImage(image, ...from, to[0] - from[0], to[1] - from[1]);
    }
  }
}

/** What a camera that turns sees, drawn straight. */
const straight = document.createElement("canvas");

function draw(context: CanvasRenderingContext2D, { look, image, pose }: Layer): void {
  const camera = engine?.tryInject("cameraManager")?.get("main");
  if (!engine || !camera) return;
  const [worldX, worldY, , , , turn, zoom] = readCameraPose(engine, camera);
  const [parallaxX, parallaxY] = look.parallax ?? [1, 1];
  // The camera of this layer. "no-parallax": that of the world. "parallax-no-zoom": what the
  // parallax adds to the place does not grow with the zoom.
  const seenBy = (place: number, parallax: number): number => {
    if (fault === "no-parallax") return place;
    const added = place * (1 - parallax);
    return fault === "parallax-no-zoom" ? place - added / zoom : place * parallax;
  };
  const moved = pose?.world ?? { x: 0, y: 0 };
  const cameraX = seenBy(worldX, parallaxX) - moved.x;
  const cameraY = seenBy(worldY, parallaxY) - moved.y;
  const { width, height } = screen;
  const scale = zoom * devicePixelRatio;
  /** The layer in a space of `across` by `down` pixels, the place (`x`, `y`) at its centre. */
  const centred = (
    target: CanvasRenderingContext2D,
    across: number,
    down: number,
    x = cameraX,
    y = cameraY,
  ): void => {
    const [left, top] = [across / 2 - x * scale, down / 2 - y * scale];
    if ("grid" in look) paintTiles(target, look, image, left, top, scale);
    else paintScenery(target, look, image, left, top, scale);
  };
  // "upright": the map does not turn. "counter-turn": it turns the other way.
  const angle = fault === "upright" ? 0 : fault === "counter-turn" ? -turn : turn;
  if (angle === 0) return centred(context, width, height);
  // "off-pivot": the map turns around the origin of the world, not around the camera.
  const [pivotX, pivotY] = fault === "off-pivot" ? [0, 0] : [cameraX, cameraY];
  const away = Math.hypot(cameraX - pivotX, cameraY - pivotY) * scale;
  context.save();
  context.translate(
    width / 2 + (pivotX - cameraX) * scale,
    height / 2 + (pivotY - cameraY) * scale,
  );
  context.rotate(-angle);
  // "tiled-turn": each tile is turned on its own.
  if (fault === "tiled-turn") centred(context, 0, 0);
  else {
    const side = 2 * Math.ceil(Math.hypot(width, height) / 2 + away);
    straight.width = straight.height = side;
    const target = straight.getContext("2d");
    if (target) centred(target, side, side, pivotX, pivotY);
    context.imageSmoothingEnabled = false;
    context.drawImage(straight, -side / 2, -side / 2);
  }
  context.restore();
}

function frame(): void {
  const width = innerWidth * devicePixelRatio;
  const height = innerHeight * devicePixelRatio;
  if (screen.width !== width || screen.height !== height) {
    [screen.width, screen.height] = [width, height];
    screen.style.width = `${innerWidth}px`;
    screen.style.height = `${innerHeight}px`;
  }
  const context = screen.getContext("2d");
  if (context) {
    context.fillStyle = "#000";
    context.fillRect(0, 0, width, height);
    for (const layer of layers) {
      // "late": a picture that takes its time. "never": it does not come.
      const wait = fault === "late" ? 700 : 0;
      const there = layer.image.complete && layer.image.naturalWidth > 0;
      if (
        there &&
        !layer.hidden() &&
        fault !== "never" &&
        performance.now() - layer.since >= wait
      ) {
        draw(context, layer);
      }
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/** "kept-actor": the backdrops of the actors that left, on the screen until the next one is made. */
const stale = new Set<Layer>();

function add(look: TilesLook | SceneryLook, caller: "useTiles" | "useScenery") {
  for (const old of stale) layers.delete(old);
  stale.clear();
  engine = useEngine();
  const image = new Image();
  image.src = look.image.url ?? "";
  const scope = getCurrentScope();
  const actor = scope?.meta.type === "actor";
  const id = actor ? useEntityId() : undefined;
  let visible = true;
  useOwnerVisibility(caller, (shown) => (visible = shown));
  // "lost-sleeper" and "lost-pooled": once hidden, it does not come back.
  let lost = false;
  const hidden = (): boolean => {
    const pooled = id !== undefined && engine !== undefined && isEntityDormant(engine, id);
    lost ||= !visible && fault === (pooled ? "lost-pooled" : "lost-sleeper");
    // "awake-sleeper" and "shown-pooled": it stays on the screen.
    return lost || (!visible && fault !== (pooled ? "shown-pooled" : "awake-sleeper"));
  };
  const pose = fault === "follow" && actor ? useTransform() : undefined;
  const layer: Layer = { look, image, since: performance.now(), pose, hidden };
  layers.add(layer);
  // "kept-scene": it stays when its scene leaves.
  if (actor || fault !== "kept-scene") {
    scope?.onCleanup(() => {
      if (actor && fault === "kept-actor") stale.add(layer);
      // "all-leave": one that leaves takes every backdrop with it.
      else if (fault === "all-leave") layers.clear();
      else layers.delete(layer);
    });
  }
  return { set: () => {} };
}

export const useTiles: BackdropEntry["useTiles"] = (look) => add(look, "useTiles");

export const useScenery: BackdropEntry["useScenery"] = (look) => add(look, "useScenery");
