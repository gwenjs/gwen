/**
 * @file The pictures of each engine, for the renderers that draw pixels (canvas, WebGL).
 */
import { createEngineLocal } from "#gwen/core";
import { GwenError, type AssetRef, type AssetValue, type GwenPluginEngine } from "@gwenjs/schema";
import { RendererErrorCodes } from "./errors.generated.js";

/** One picture file of one engine. */
export interface Picture {
  /** What to draw. Undefined until it can be drawn. */
  readonly source: AssetValue<"image"> | undefined;
  /** Settles once: resolves when `source` is there, rejects when the file cannot be loaded. */
  readonly ready: Promise<void>;
}

/** By url. Annotated: a game that never calls `pictureOf` holds nothing of the loader. */
const pictures = /* @__PURE__ */ createEngineLocal(() => new Map<string, Picture>());

function load(url: string, forget: () => void): Picture {
  const image = new Image();
  // A CSS picture of a file of the same origin shares the cache only with no attribute.
  if (new URL(url, document.baseURI).origin !== location.origin) image.crossOrigin = "anonymous";
  image.src = url;
  const picture: { source: HTMLImageElement | undefined; readonly ready: Promise<void> } = {
    source: undefined,
    ready: image.decode().then(
      () => void (picture.source = image),
      (cause: unknown) => {
        forget();
        throw new GwenError(
          RendererErrorCodes.IMAGE_LOAD_FAILED,
          `The picture "${url}" cannot be loaded.`,
          {
            cause,
            hint: __GWEN_DEV__
              ? "Check the url. A server of another origin must send Access-Control-Allow-Origin."
              : undefined,
          },
        );
      },
    ),
  };
  return picture;
}

/**
 * The picture of `ref`, for a renderer that draws pixels.
 *
 * While the file loads, `source` is undefined and `ready` is pending. It is the same object for
 * everybody, and it is filled in place: a renderer reads `source` when it draws and draws nothing
 * until then. There is no placeholder.
 *
 * Two looks, or ten actors, with one url get the same object, so one load. The url is the file:
 * another `key` changes nothing, and each engine has its own pictures. A url already known comes
 * first, then `assets.has(ref)`, then a load. When `assets` is still loading the file, the loader
 * loads it too: `AssetsService` has no way to wait for it.
 *
 * A picture that cannot be loaded rejects `ready` with `RENDERER:IMAGE_LOAD_FAILED`: the url is in
 * the message and the browser error is its `cause`. The engine forgets the url: the next
 * `pictureOf` is a new object and a new request. The old object stays failed. The loader never
 * tries again alone. `ready` stays rejected and is not caught inside: when no renderer handles it,
 * the browser reports it, with the url. A renderer must not swallow it.
 *
 * The loader holds the engine weakly and opens nothing else, so there is nothing to call when the
 * engine ends. A load that ends after the engine throws nothing. It never closes an `ImageBitmap`
 * of `assets`: it is not its own. The GPU textures belong to each renderer.
 *
 * A picture of the official `assets` package is an `ImageBitmap`, with its alpha already
 * multiplied. What the loader makes itself is always an `HTMLImageElement`, not multiplied.
 * `pictureOf` changes nothing: a WebGL renderer tests `source instanceof ImageBitmap`.
 *
 * A url of another origin is loaded with `crossOrigin = "anonymous"`, else a canvas and WebGL
 * refuse its pixels later. A url of the same origin gets no attribute, so a CSS picture of the
 * same file can use the same cache. The server of the other origin must send
 * `Access-Control-Allow-Origin`, with `*` or the origin of the game. Without it:
 * `RENDERER:IMAGE_LOAD_FAILED`.
 *
 * @throws {GwenError} `CORE:ENGINE_DISPOSED` after `engine.stop()`.
 */
export function pictureOf(engine: GwenPluginEngine, ref: AssetRef<"image">): Picture {
  const byUrl = pictures.get(engine);
  const known = byUrl.get(ref.url);
  if (known !== undefined) return known;
  const assets = engine.tryInject("assets");
  const picture =
    assets?.has(ref) === true
      ? { source: assets.get(ref), ready: Promise.resolve() }
      : load(ref.url, () => byUrl.delete(ref.url));
  byUrl.set(ref.url, picture);
  return picture;
}
