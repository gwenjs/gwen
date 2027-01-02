/**
 * A small renderer of `#gwen/backdrop` on a canvas: the maps of tiles and the scenery, and the looks
 * of `#gwen/visual` that the suite puts with them. It computes its own places. `?fault=` plants one
 * fault in it.
 */
import { isEntityDormant, useEngine } from "@gwenjs/core";
import { useEntityId, useTransform } from "@gwenjs/core/actor";
import { getCurrentScope } from "@gwenjs/kit";
import { readCameraPose, useOwnerVisibility } from "@gwenjs/renderer-core";
import {
  CoreErrorCodes,
  GwenError,
  type BackdropEntry,
  type BackdropStyle,
  type BoxLook,
  type ImageLook,
  type SceneryLook,
  type TilesLook,
  type VisualEntry,
} from "@gwenjs/schema";

const fault = new URLSearchParams(location.search).get("fault");

const screen = document.body.appendChild(document.createElement("canvas"));
screen.style.cssText = "position:fixed;left:0;top:0";
document.body.style.cssText = "margin:0;background:#000";
interface Backdrop {
  readonly look: TilesLook | SceneryLook;
  readonly image: HTMLImageElement;
  /** "follow": the transform of the actor that made it. */
  readonly pose: ReturnType<typeof useTransform> | undefined;
}

/** A viewport on the canvas, in device pixels, and the camera it is seen with. */
interface View {
  readonly camera: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A backdrop or a look, on the canvas. */
interface Layer {
  /** 0 behind the looks, 1 a look, 2 in front of them. */
  readonly side: 0 | 1 | 2;
  readonly style: { -readonly [K in keyof BackdropStyle]: BackdropStyle[K] };
  readonly paint: (context: CanvasRenderingContext2D, view: View) => void;
  /** Whether the life of its owner takes it off the screen. */
  readonly hidden: () => boolean;
}

const layers = new Set<Layer>();

/** In the world: left, top, width, height. */
type Box = readonly [number, number, number, number];

/** Where each backdrop is, by what paints it. */
const boxes = new Map<Layer["paint"], () => Box>();

const overlap = ([x, y, w, h]: Box, [atX, atY, across, down]: Box): boolean =>
  x < atX + across && atX < x + w && y < atY + down && atY < y + h;

/** Whether `over`, drawn after `under`, is a backdrop that covers a part of it. */
function covers(over: Layer, under: Layer): boolean {
  const [top, bottom] = [boxes.get(over.paint), boxes.get(under.paint)];
  return top !== undefined && bottom !== undefined && overlap(top(), bottom());
}
let engine: ReturnType<typeof useEngine> | undefined;

/** "unrounded": a line is left between two pixels. */
const line = fault === "unrounded" ? (exact: number) => exact : Math.round;

/** A side of a map or of a tile: a whole number above 0. */
const side = (value: number): boolean => Number.isInteger(value) && value > 0;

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
  const { tiles, tileSizePx = 16 } = grid;
  // "any-side": a side that is wrong is replaced, and the map is drawn.
  const fixed = (value: number, other: number): number =>
    side(value) || fault !== "any-side" ? value : other;
  const columns = fixed(grid.mapWidthTiles, 4);
  const size = fixed(tileSizePx, 16);
  let rows = fixed(grid.mapHeightTiles, 2);
  // A wrong side of the map or of a tile: nothing is drawn. "any-height": the height is not looked at.
  const sides = fault === "any-height" ? [columns, size] : [columns, rows, size];
  if (!sides.every(side)) return;
  // "long-tiles": the numbers go on past the map, then from the first one again.
  const long = fault === "long-tiles";
  if (long) rows = Math.max(rows, Math.ceil(tiles.length / columns));
  // "part-tile": a part of a tile at a side of the picture counts as a tile.
  const whole = fault === "part-tile" ? Math.ceil : Math.floor;
  const perRow = whole(image.naturalWidth / size);
  const count = perRow * whole(image.naturalHeight / size);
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
      const index = read * columns + column;
      // "filled": a tile in every hole.
      let number = tiles[long ? index % tiles.length : index] || (fault === "filled" ? 1 : 0);
      // "rounded-number": a number that is negative or not whole is drawn. "throw-call" too, so
      // that a later step has a wrong pixel.
      if (fault === "rounded-number" || fault === "throw-call") {
        number = Math.floor(Math.abs(number));
      }
      // "wrapped-number": above the tiles of the picture, it starts again at the first one.
      if (fault === "wrapped-number" && number > count) number = ((number - 1) % count) + 1;
      if (!side(number) || number > count) continue;
      const tile = fault === "off-by-one" ? number % 8 : number - 1;
      const left = line(x + (at[0] + column * size) * scale);
      const right = line(x + (at[0] + (column + 1) * size) * scale);
      context.drawImage(
        image,
        (tile % perRow) * size + beside + cut,
        Math.floor(tile / perRow) * size + cut,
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

function draw(
  context: CanvasRenderingContext2D,
  view: View,
  { look, image, pose }: Backdrop,
): void {
  const camera = engine?.tryInject("cameraManager")?.get(view.camera);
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
  const { width, height } = view;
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

/** The viewports of the game, or the whole canvas before there is one. */
function viewsNow(): readonly View[] {
  const { width, height } = screen;
  const viewports = [...(engine?.tryInject("viewportManager")?.getAll().values() ?? [])];
  if (!viewports.length) return [{ camera: "main", x: 0, y: 0, width, height }];
  return viewports.map(({ id, region }) => ({
    camera: id,
    x: region.x * width,
    y: region.y * height,
    width: region.width * width,
    height: region.height * height,
  }));
}

/** "views-once": the viewports a backdrop found at its first frame. */
const found = new WeakMap<Layer, readonly View[]>();

/** The views a layer is drawn in. A look is drawn in each one. */
function viewsOf(layer: Layer, now: readonly View[]): readonly View[] {
  if (layer.side === 1) return now;
  // "first-view": a backdrop is in the first viewport alone.
  if (fault === "first-view") return now.slice(0, 1);
  // "one-camera": every viewport shows it as the first camera sees it.
  if (fault === "one-camera") return now.map((view) => ({ ...view, camera: "main" }));
  if (fault !== "views-once") return now;
  const first = found.get(layer) ?? now;
  found.set(layer, first);
  return first;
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
    const made = [...layers].filter(
      ({ style, hidden }) => !hidden() && (style.visible !== false || fault === "no-visible"),
    );
    // "first-on-top": of two with one order in front of the looks, the one made first is in front.
    const front = made.filter(({ side }) => side === 2);
    const shown =
      fault === "first-on-top"
        ? [...made.filter(({ side }) => side !== 2), ...front.reverse()]
        : made;
    // "by-order": the looks are sorted with the backdrops. "no-order": `order` is not read.
    const side = (layer: Layer): number => (fault === "by-order" ? 0 : layer.side);
    const order = ({ style }: Layer): number => (fault === "no-order" ? 0 : (style.order ?? 0));
    shown.sort((one, other) => side(one) - side(other) || order(one) - order(other));
    // "no-loser": of two backdrops that overlap, the lower one is not drawn.
    const drawn =
      fault === "no-loser"
        ? shown.filter((layer, at) => !shown.slice(at + 1).some((over) => covers(over, layer)))
        : shown;
    const now = viewsNow();
    for (const layer of drawn) {
      for (const view of viewsOf(layer, now)) {
        context.save();
        // "uncut": a backdrop is not cut at the sides of its viewport.
        if (layer.side === 1 || fault !== "uncut") {
          context.beginPath();
          context.rect(view.x, view.y, view.width, view.height);
          context.clip();
        }
        context.translate(view.x, view.y);
        context.globalAlpha = fault === "no-opacity" ? 1 : (layer.style.opacity ?? 1);
        layer.paint(context, view);
        context.restore();
      }
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/** "kept-actor": the backdrops of the actors that left, on the screen until the next one is made. */
const stale = new Set<Layer>();

function add(
  side: Layer["side"],
  style: Layer["style"],
  paint: Layer["paint"],
  caller: "useTiles" | "useScenery" | "useBox" | "useImage",
) {
  for (const old of stale) layers.delete(old);
  stale.clear();
  engine = useEngine();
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
  const layer: Layer = { side, style, paint, hidden };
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
}

const load = (url: string | undefined): HTMLImageElement => {
  const image = new Image();
  image.src = url ?? "";
  return image;
};

const there = (image: HTMLImageElement): boolean => image.complete && image.naturalWidth > 0;

function backdrop(look: TilesLook | SceneryLook, caller: "useTiles" | "useScenery") {
  // "unasked": no picture is loaded.
  const image = load(fault === "unasked" ? "" : look.image.url);
  const since = performance.now();
  const actor = getCurrentScope()?.meta.type === "actor";
  const pose = fault === "follow" && actor ? useTransform() : undefined;
  const { front, order, opacity, visible, at } = look;
  const grid = "grid" in look ? look.grid : undefined;
  // "throw-call": throws at the call, on a wrong size of a tile and on a map of 200 columns.
  if (fault === "throw-call" && grid) {
    if (!side(grid.tileSizePx ?? 16) || grid.mapWidthTiles === 200) {
      throw new GwenError(CoreErrorCodes.PLUGIN_SETUP_ERROR, "boom at the call.");
    }
  }
  // "throw-drawing": a map with a number that is not whole takes its time, then throws once as it
  // is drawn, after the page has answered.
  const throws =
    fault === "throw-drawing" &&
    grid !== undefined &&
    Array.from(grid.tiles).some((number) => !Number.isInteger(number));
  let thrown = false;
  const style: Layer["style"] = { order, opacity, visible, ...(at && { at }) };
  let placed = false;
  // "front-ignored": every backdrop is behind the looks.
  const layerSide = front && fault !== "front-ignored" ? 2 : 0;
  const paint = (context: CanvasRenderingContext2D, view: View): void => {
    // "drawn-early": something stands for a picture that is not there yet.
    if (!there(image) && fault === "drawn-early") {
      context.fillStyle = "#808080";
      context.fillRect(view.width / 2, view.height / 2, 64, 32);
    }
    // "late": a picture that takes its time. "never": it does not come.
    const wait = fault === "late" || throws ? 700 : 0;
    if (there(image) && fault !== "never" && performance.now() - since >= wait) {
      if (throws && !thrown) {
        thrown = true;
        // Not in the frame loop, which must go on.
        queueMicrotask(() => {
          throw new GwenError(CoreErrorCodes.PLUGIN_SETUP_ERROR, "boom at drawing.");
        });
      }
      draw(context, view, { look: { ...look, ...(style.at && { at: style.at }) }, image, pose });
    }
  };
  boxes.set(paint, () => {
    const [x, y] = style.at ?? [0, 0];
    if (!("grid" in look)) return [x, y, image.naturalWidth, image.naturalHeight];
    const { mapWidthTiles, mapHeightTiles, tileSizePx = 16 } = look.grid;
    return [x, y, mapWidthTiles * tileSizePx, mapHeightTiles * tileSizePx];
  });
  add(layerSide, style, paint, caller);
  // "throw-cleanup" and "tells-cleanup": the cleanup of a big map throws, or tells an error.
  if (grid?.mapWidthTiles === 200) {
    getCurrentScope()?.onCleanup(() => {
      if (fault === "tells-cleanup") tell("error", "told at cleanup");
      if (fault !== "throw-cleanup") return;
      throw new GwenError(CoreErrorCodes.PLUGIN_SETUP_ERROR, "boom at cleanup.");
    });
  }
  const tell = (level: "error" | "fatal" | "warning", message: string): void =>
    engine?.errors.emit({ level, code: CoreErrorCodes.PLUGIN_SETUP_ERROR, message });
  // "tells-error", "warns" and "fails": told on `engine.errors`, and the pixels are right.
  if (grid && fault === "warns") tell("warning", "a warning");
  if (fault === "tells-error" && grid?.tiles.length === 12) tell("error", "told of a long map");
  if (fault === "fails" && look.image.key === "backdrop-wide") tell("fatal", "failed");
  return {
    // "no-set-order", "no-set-opacity" and "no-set-visible": `set` does not hear one of them.
    set: (change: Layer["style"]): void => {
      // "set-lost": `set` does not hear `at`. "first-set": it hears the first one alone.
      if (change.at !== undefined && fault !== "set-lost" && !(fault === "first-set" && placed)) {
        [style.at, placed] = [change.at, true];
      }
      if (change.order !== undefined && fault !== "no-set-order") style.order = change.order;
      if (change.opacity !== undefined && fault !== "no-set-opacity") {
        style.opacity = change.opacity;
      }
      if (change.visible !== undefined && fault !== "no-set-visible") {
        style.visible = change.visible;
      }
    },
  };
}

export const useTiles: BackdropEntry["useTiles"] = (look) => backdrop(look, "useTiles");

export const useScenery: BackdropEntry["useScenery"] = (look) => backdrop(look, "useScenery");

/** A look of the suite: its top left corner from its anchor, on an actor at (0, 0). */
function look(
  { w = 0, h = 0, anchor: [x, y] = [0.5, 0.5] }: BoxLook | ImageLook,
  paint: (context: CanvasRenderingContext2D, box: [number, number, number, number]) => void,
  caller: "useBox" | "useImage",
) {
  const placed = (context: CanvasRenderingContext2D, view: View): void => {
    const camera = engine?.tryInject("cameraManager")?.get(view.camera);
    if (!engine || !camera) return;
    const [cameraX, cameraY, , , , , zoom] = readCameraPose(engine, camera);
    const scale = zoom * devicePixelRatio;
    paint(context, [
      view.width / 2 + (-x * w - cameraX) * scale,
      view.height / 2 + (-y * h - cameraY) * scale,
      w * scale,
      h * scale,
    ]);
  };
  add(1, {}, placed, caller);
  return { set: () => {} };
}

const useBox: VisualEntry["useBox"] = (box) =>
  look(
    box,
    (context, place) => {
      context.fillStyle = box.color;
      context.fillRect(...place);
    },
    "useBox",
  );

const useImage: VisualEntry["useImage"] = (picture) => {
  const image = load(picture.image.url);
  const paint = (context: CanvasRenderingContext2D, place: [number, number, number, number]) => {
    if (there(image)) context.drawImage(image, ...place);
  };
  return look(picture, paint, "useImage");
};

/** "no-visual": the page is given no `#gwen/visual`. */
export const visual: VisualEntry | undefined =
  fault === "no-visual"
    ? undefined
    : { useBox, useImage, preloadImage: (image) => load(image.url).decode() };
