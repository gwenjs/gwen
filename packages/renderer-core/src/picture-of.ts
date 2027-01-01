/** @file The pictures of each engine, for the renderers that draw pixels (canvas, WebGL). */
import { createEngineLocal } from "#gwen/core";
import { GwenError, type AssetRef, type GwenPluginEngine } from "@gwenjs/schema";
import { RendererErrorCodes } from "./errors.generated.js";
import { nameOf } from "./picture-name.js";
import { checkSize, SVG } from "./svg-size.js";

/** One picture file of one engine. */
export interface Picture {
  /** What to draw. Undefined until it can be drawn. */
  readonly source: HTMLImageElement | undefined;
  /** Settles once: resolves when `source` is there, rejects when the file cannot be loaded. */
  readonly ready: Promise<void>;
}

/** By url. Annotated: a game that never calls `pictureOf` holds nothing of the loader. */
const pictures = /* @__PURE__ */ createEngineLocal(() => new Map<string, Picture>());

/** Async, so a url the browser cannot parse rejects like a file it cannot load. */
async function request(image: HTMLImageElement, url: string): Promise<void> {
  // A CSS picture of a file of the same origin shares the cache only with no attribute.
  const target = new URL(url, document.baseURI);
  if (target.origin !== location.origin) image.crossOrigin = "anonymous";
  image.src = url;
  await image.decode();
  await checkSize(image, target, url);
}

function load(url: string, forget: () => void): Picture {
  const image = new Image();
  const picture: { source: HTMLImageElement | undefined; readonly ready: Promise<void> } = {
    source: undefined,
    ready: request(image, url).then(
      () => void (picture.source = image),
      (cause: unknown) => {
        forget();
        // A refusal of the size says more than the browser does.
        if (cause instanceof GwenError) throw cause;
        throw new GwenError(
          RendererErrorCodes.IMAGE_LOAD_FAILED,
          `The picture "${nameOf(url)}" cannot be loaded.`,
          {
            cause,
            hint: __GWEN_DEV__
              ? "Check the url. A server of another origin must send Access-Control-Allow-Origin." +
                (SVG.test(url) ? " Save an SVG in UTF-8, or name its encoding in its prolog." : "")
              : undefined,
          },
        );
      },
    ),
  };
  return picture;
}

/**
 * The picture of `ref`, for a renderer that draws pixels: `{ source, ready }`.
 * While the file loads, `source` is undefined and `ready` is pending.
 *
 * Two looks, or ten actors, with one url get the same object, so one load. The url is the file:
 * another `key` changes nothing, and each engine has its own pictures.
 *
 * A picture that cannot be loaded rejects `ready` with `RENDERER:IMAGE_LOAD_FAILED`: the url is in
 * the message and the browser error is its `cause`. A `data:` url is named short there, see
 * `getPictureName`. The engine forgets the url: the next `pictureOf` is a new object and a new
 * request. The old object stays failed. The loader never tries again alone.
 *
 * A url of another origin is loaded with `crossOrigin = "anonymous"`, else a canvas and WebGL
 * refuse its pixels later. A url of the same origin gets no attribute, so a CSS picture of the
 * same file can use the same cache. The server of the other origin must send
 * `Access-Control-Allow-Origin`, with `*` or the origin of the game. Without it:
 * `RENDERER:IMAGE_LOAD_FAILED`.
 *
 * An SVG can say no size: its root gives neither `width` nor `height` as a length (nothing, `100%`,
 * `auto`). `pictureOf` then gives it the size of its `viewBox`, rounded, at least 1. Without a
 * usable `viewBox`, the size is 300 by 150. `source` may then hold a `data:` url.
 *
 * To find such a file, some pictures are read a second time: those of natural width 300 or natural
 * height 150 whose url names no bitmap. The second read uses `fetch`. A `data:` url is read without
 * it.
 *
 * An SVG that cannot be read or repaired is refused: `RENDERER:IMAGE_LOAD_FAILED`. To repair it,
 * write `width` and `height` in the root of the SVG, not 300 wide nor 150 tall. Or allow the file
 * in `connect-src` and `data:` in `img-src` of your CSP. A url with no extension whose read fails
 * is not refused: it stays as the browser sizes it.
 *
 * A picture with a natural width or height of 0 is refused too: `RENDERER:IMAGE_LOAD_FAILED`, with
 * no `cause`.
 *
 * Known limit: an SVG in UTF-16 with no size is not repaired. It stays 300 by 150, with no message.
 * Save it in UTF-8.
 *
 * Known limit: a `<?xml-stylesheet?>` before the root is lost when the file is repaired. Put the
 * style in the root, or write a size.
 *
 * Known limit: in Firefox, `drawImage` keeps the ratio of an SVG that says its size, so a stretched
 * one does not fill its box. Draw it at its own size on a canvas, then stretch that canvas.
 *
 * @throws {GwenError} `CORE:ENGINE_DISPOSED` after `engine.stop()`.
 */
export function pictureOf(engine: GwenPluginEngine, ref: AssetRef<"image">): Picture {
  const byUrl = pictures.get(engine);
  const known = byUrl.get(ref.url);
  if (known !== undefined) return known;
  const picture = load(ref.url, () => {
    // After `forgetPicture`, the url may be the one of a newer picture.
    if (byUrl.get(ref.url) === picture) byUrl.delete(ref.url);
  });
  byUrl.set(ref.url, picture);
  return picture;
}

/**
 * The engine drops the url of `ref`, for a plugin that frees pictures: the next `pictureOf` is a
 * new object and a new load. It goes by url: another `key` with the same url drops it. Another
 * engine keeps its picture.
 *
 * It touches nothing else: who holds the old object keeps `source` and `ready`, and a load that
 * runs goes on. When the old load fails later, the new picture stays.
 *
 * For a url never asked, or after `engine.stop()`, it does nothing and throws nothing. The browser
 * may answer the new load from its own cache.
 */
export function forgetPicture(engine: GwenPluginEngine, ref: AssetRef<"image">): void {
  pictures.peek(engine)?.delete(ref.url);
}
