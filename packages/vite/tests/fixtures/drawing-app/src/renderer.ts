/**
 * A small renderer of `#gwen/visual` made of `div`s: a picture is the background of one. `?fault=`
 * plants one fault in it.
 */
import { isEntityDormant, useEngine } from "@gwenjs/core";
import { useEntityId, useTransform } from "@gwenjs/core/actor";
import { getCurrentScope } from "@gwenjs/kit";
import { pictureOf } from "@gwenjs/renderer-core";
import {
  CoreErrorCodes,
  GwenError,
  type AssetRef,
  type BoxLook,
  type ImageLook,
} from "@gwenjs/schema";

const fault = new URLSearchParams(location.search).get("fault");

/** What `set` loses once the look was drawn: one planted fault for each. */
const LATE: Readonly<Record<string, readonly string[]>> = {
  "box-late-size": ["w", "h"],
  "box-late-color": ["color"],
  "picture-late-frame": ["frame"],
  "picture-late-opacity": ["opacity"],
  "picture-late-tint": ["tint"],
};

interface Drawn {
  rank(): number;
  created: number;
  draw(z: number): void;
}

const looks: Drawn[] = [];
let created = 0;

function frame(): void {
  const sorted = looks.toSorted((a, b) => a.rank() - b.rank() || a.created - b.created);
  sorted.forEach((each, z) => each.draw(z));
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/** The size of a look in this frame, and the style that paints it. */
type Painted = readonly [w: number, h: number, style: string];

/** Draws `element` at the pose of the actor. */
function use<L extends BoxLook | ImageLook>(
  look: L,
  element: HTMLElement,
  paint: (look: L) => Painted,
) {
  let current = look;
  const picture = "image" in look;
  /** A fault of boxes, or the one of pictures, named "picture-…". */
  const is = (name: string): boolean => fault === (picture ? `picture-${name}` : name);
  /** "pictures-front" and "pictures-back" put one kind over the other, whatever the `order`. */
  const kind = (): number => {
    if (!picture) return 0;
    return fault === "pictures-front" ? 1000 : fault === "pictures-back" ? -1000 : 0;
  };
  const live = (): number => {
    const { order = 0 } = current;
    if (fault === "order") return 0;
    return kind() + (fault === "half-order" ? Math.trunc(order) : order);
  };
  // "sorted-made" and "sorted-drawn": the rank is read once, then kept.
  let frozen = fault === "sorted-made" ? live() : undefined;
  const rank = (): number => frozen ?? live();
  const engine = useEngine();
  const id = useEntityId();
  const scope = getCurrentScope();
  // Asked before `useTransform`, which gives one: did the game give this actor a transform?
  const placed = engine.tryInject("transform:2d")?.has(id) === true;
  const pose = useTransform();
  const div = document.body.appendChild(element);
  let [released, asleep] = [false, false];
  // Once true, they stay true. `plain`: released while no modal scene covered the actor.
  let [slept, gone, plain] = [false, false, false];
  let copy: HTMLDivElement | undefined;
  // True once the look was drawn, a picture with its file loaded.
  let onScreen = false;
  const drawn: Drawn = {
    rank,
    created: ++created,
    draw(z) {
      // Under a modal scene every scope is "covered": what it was before is kept.
      const covered = scope?.state === "covered";
      const pooled = isEntityDormant(engine, id);
      if (!covered) asleep = !pooled && scope?.state === "dormant";
      // The fault "modal-pool": what happens under a modal scene is never read.
      // "scene-asleep": a look whose scene sleeps is drawn as that of a live one.
      const sleeping = fault === "scene-asleep" && scope?.state === "asleep";
      if (!(fault === "modal-pool" && covered)) released = pooled && !sleeping;
      slept ||= asleep;
      gone ||= pooled;
      plain ||= pooled && !covered;
      // Faults of an actor with no transform. "always" reads no state: once released, an actor
      // with a transform has no pose to read, so it stays undrawn.
      const seen = plain ? "bare-pool" : "bare-modal";
      const kept = !placed && (fault === "always" || fault === seen);
      const hidden = released && !kept && fault !== "pool";
      const dormant = asleep && fault !== "sleep" && fault !== "always";
      const awake = !hidden && !dormant && !(slept && fault === "wake");
      const { anchor, opacity = 1, visible = true } = current;
      const [w, h, style] = paint(current);
      onScreen ||= w > 0;
      // The first draw of a picture is the one with its file loaded.
      if (fault === "sorted-drawn" && w > 0) frozen ??= live();
      const [ax, ay] = (is("anchor") ? undefined : anchor) ?? [0.5, 0.5];
      let { x, rotation, scaleX, scaleY } = pose.world;
      const { y } = pose.world;
      if (fault === "no-transform" && x === 0 && y === 0) x = 40;
      if (is("rotation")) rotation = 0;
      if (is("reversed")) rotation = -rotation;
      if (fault === "tilt" && rotation !== 0) rotation += Math.PI / 36;
      if (is("scale")) [scaleX, scaleY] = [1, 1];
      if (fault === "nudge") x += 0.5;
      if (fault === "shift") x += 2;
      const shown = awake && fault !== "blank" && (visible || fault === "visible");
      const offset = (sx: number, sy: number) => `translate(${-ax * w * sx}px,${-ay * h * sy}px)`;
      const turn = `rotate(${rotation}rad) scale(${scaleX},${scaleY})`;
      // "picture-pivot": turned about the top left corner. With no turn, the place is the same.
      const posed = is("pivot") ? `${offset(scaleX, scaleY)} ${turn}` : `${turn} ${offset(1, 1)}`;
      div.style.cssText = [
        "position:fixed;left:0;top:0;transform-origin:0 0",
        `width:${w}px;height:${h}px;z-index:${z};${style}`,
        `transform:translate(${innerWidth / 2 + x}px,${innerHeight / 2 + y}px) ${posed}`,
        `opacity:${is("opacity") ? 1 : opacity}`,
        `visibility:${shown ? "visible" : "hidden"}`,
      ].join(";");
      if (fault === "twice" && gone) {
        copy ??= document.body.appendChild(document.createElement("div"));
        copy.style.cssText = div.style.cssText;
      }
    },
  };
  looks.push(drawn);
  return {
    set(change: Partial<L>): void {
      // A reused actor keeps the look of its first life.
      if (fault === "stale" && gone) return;
      const kept = is("size") ? { w: current.w, h: current.h } : {};
      // "set-order" is the fault of every look, "picture-set-order" of the pictures only.
      const deaf = fault === "set-order" || is("set-order") ? { order: current.order } : {};
      const prefix = picture ? "picture-" : "box-";
      const lost = onScreen && fault?.startsWith(prefix) ? LATE[fault] : undefined;
      const heard = Object.entries(change).filter(([key]) => !lost?.includes(key));
      current = { ...current, ...Object.fromEntries(heard), ...kept, ...deaf };
      if (fault === "equal-order") drawn.created = ++created;
    },
  };
}

/** "throws" and "picture-throws": the renderer fails on a box, or on a picture. */
function failOn(name: string): void {
  if (fault !== name) return;
  throw new GwenError(CoreErrorCodes.PLUGIN_SETUP_ERROR, "The renderer broke.");
}

export function useBox(look: BoxLook) {
  failOn("throws");
  return use(look, document.createElement("div"), ({ w, h, color, round = false }) => {
    const radius = round && fault !== "round" ? "50%" : "0";
    return [w, h, `background:${color};border-radius:${radius}`];
  });
}

const loaded = new Map<string, HTMLImageElement>();

/** The size of a picture on the screen, and the part of the file it shows. */
function sized({ image, w, h, frame: given, repeat }: ImageLook) {
  const file = loaded.get(image.url);
  const whole = [0, 0, file?.width ?? 0, file?.height ?? 0] as const;
  // "repeat-file": with `repeat`, the whole file is repeated, not the frame.
  const unframed = fault === "picture-frame" || (fault === "repeat-file" && repeat !== undefined);
  const part = (unframed ? undefined : given) ?? whole;
  const none = w === undefined && h === undefined;
  const [, , fw, fh] = fault === "size-none" && none ? whole : part;
  const [nw, nh] = repeat ?? [fw, fh];
  // The other side is that of one copy with `repeat`, else it keeps the ratio.
  const natural = repeat ? fault !== "size-repeat" : fault === "size-side";
  return {
    file,
    part,
    w: w ?? (h === undefined || natural ? nw : (h * fw) / fh),
    h: h ?? (w === undefined || natural ? nh : (w * fh) / fw),
  };
}

/** Draws the texels of `look`: the style of the element enlarges them. */
function develop(look: ImageLook, first: ImageLook, drawn: Painted | undefined): Painted {
  const { file, part, ...now } = sized(look);
  // "size-set": a side never given is computed once.
  const once = fault === "size-set" ? sized(first) : now;
  const [w, h] = [look.w ?? drawn?.[0] ?? once.w, look.h ?? drawn?.[1] ?? once.h];
  const [x, y, fw, fh] = part;
  const { flipX = false, flipY = false, tint, pixelated = false, repeat } = look;
  const [cw, ch] = (fault === "picture-repeat" ? undefined : repeat) ?? [w, h];
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!file || !context || fault === "no-picture") return [0, 0, ""];
  // "picture-at-box": the file itself is drawn at the size of the box, not at its own.
  const atBox = fault === "picture-at-box";
  const [tw, th] = atBox ? [cw, ch] : [fw, fh];
  [canvas.width, canvas.height] = [(w / cw) * tw, (h / ch) * th];
  // Hard pixels stay hard when the draw enlarges them.
  context.imageSmoothingEnabled = !(atBox && pixelated);
  const mirrored = fault === "mirror-smooth" && !pixelated;
  const across = fault !== "flip-x" && flipX !== mirrored;
  const down = fault !== "flip-y" && flipY;
  context.translate(across ? canvas.width : 0, down ? canvas.height : 0);
  context.scale(across ? -1 : 1, down ? -1 : 1);
  for (let left = 0; left < canvas.width; left += tw) {
    for (let top = 0; top < canvas.height; top += th) {
      context.drawImage(file, x, y, fw, fh, left, top, tw, th);
    }
  }
  if (tint && fault !== "picture-tint") {
    // The pictures of the suite have no clear pixel: the tint paints no other one.
    context.globalCompositeOperation = "multiply";
    context.fillStyle = tint;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  const hard = fault === "hard" || (pixelated && fault !== "blurred");
  // A background, not the canvas itself: turned, a canvas element takes its texels another way.
  const background = `background:url(${canvas.toDataURL()}) 0 0/100% 100%`;
  return [w, h, `${background};image-rendering:${hard ? "pixelated" : "auto"}`];
}

export function useImage(look: ImageLook) {
  failOn("picture-throws");
  // Developed again only when a `set` changed the look, or when the file was not there yet.
  let last: readonly [ImageLook, Painted] | undefined;
  // "picture-late-size": a side never given stays that of the first draw.
  let drawn: Painted | undefined;
  return use(look, document.createElement("div"), (current) => {
    if (last?.[0] !== current || last[1][0] === 0) {
      last = [current, develop(current, look, fault === "picture-late-size" ? drawn : undefined)];
    }
    if (last[1][0] > 0) drawn ??= last[1];
    return last[1];
  });
}

/** "picture-no-ratio": an SVG that says its size is written with no ratio to keep. */
function noRatio(url: string): string {
  const [head = "", body = ""] = url.split(",");
  if (!head.startsWith("data:image/svg")) return url;
  const text = decodeURIComponent(body);
  if (!/^<svg[^>]*\swidth=/.test(text)) return url;
  return `${head},${encodeURIComponent(text.replace("<svg", '<svg preserveAspectRatio="none"'))}`;
}

export async function preloadImage(ref: AssetRef<"image">): Promise<void> {
  // Read first: after an `await`, there is no current engine.
  const engine = useEngine();
  if (fault === "never") await new Promise(() => {});
  // Resolves with no picture loaded.
  if (fault === "no-load") return;
  if (fault === "late") await new Promise((done) => setTimeout(done, 1000));
  const { url } = ref;
  // The file as the browser sizes it: an SVG with no size is then 300 by 150.
  if (fault === "svg-plain") {
    const image = new Image();
    image.src = url;
    await image.decode();
    loaded.set(url, image);
    return;
  }
  // Bytes that are no picture: `ready` rejects.
  const asked =
    fault === "reject"
      ? { ...ref, url: "data:image/png;base64,AAAA" }
      : fault === "picture-no-ratio"
        ? { ...ref, url: noRatio(url) }
        : ref;
  const picture = pictureOf(engine, asked);
  await picture.ready;
  if (picture.source) loaded.set(url, picture.source);
}
