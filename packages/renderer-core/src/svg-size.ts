/** @file An SVG that says no size: browsers size it each their own way, so one is written in it. */
import { GwenError } from "@gwenjs/schema";
import { RendererErrorCodes } from "./errors.generated.js";
import { nameOf } from "./picture-name.js";

/** Urls that name their kind, before `?` or `#`. */
const BITMAP = /^data:image\/(?!svg)|^(?!data:)[^?#]*\.(png|jpe?g|webp|gif|avif)(?=[?#]|$)/i;
export const SVG = /^data:image\/svg\+xml|^(?!data:)[^?#]*\.svg(?=[?#]|$)/i;
/** A number and its unit: not `%`, not `auto`. */
const LENGTH = /^\s*\+?(\d*\.)?\d+(e[+-]?\d+)?[a-z]*\s*$/i;

/**
 * Says if a loaded picture is an SVG.
 *
 * - `true`: an address that ends in `.svg`, in any case, before `?` or `#`, and a
 *   `data:image/svg+xml` url.
 * - `true` too for an address that does not say its kind (no extension, or another one, as in
 *   `/badge.php`) and whose file the browser says is `image/svg+xml`, in its `performance` entries.
 * - `false`: a bitmap address, another `data:` url, a `blob:` url even of an SVG, and a file whose
 *   kind the browser does not say or says to be another one.
 *
 * Safari never gives the `contentType` of a file: there, an address that does not say its kind
 * gives `false`. Ask it once the picture is loaded. It keeps nothing: a caller that asks at each
 * frame keeps the answer. It reads the `src` of the image: after `pictureOf` has given an SVG a
 * size, that is a `data:` url. After 250 files (the default of `performance`), the browser may no
 * longer say the kind of a new one.
 */
export function isSvgPicture({ src }: HTMLImageElement): boolean {
  if (BITMAP.test(src)) return false;
  if (SVG.test(src)) return true;
  // Chromium and Firefox name an entry with the hash; a file loaded before keeps the name without.
  return [src, src.replace(/#.*/, "")].some((name) =>
    performance
      .getEntriesByName(name, "resource")
      .some((entry) => "contentType" in entry && entry.contentType === "image/svg+xml"),
  );
}

/**
 * `bytes` as text: UTF-8 when they are, else as the prolog names them, else as `type` does. Browsers
 * do not agree on which of the two wins. A prolog that says UTF-8 is then false.
 */
function decode(bytes: ArrayBuffer | Uint8Array, type: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const head = new TextDecoder("latin1").decode(bytes.slice(0, 200));
    const prolog = /^<\?xml[^>]*\sencoding\s*=\s*["'](?!utf-8)([\w-]+)/i.exec(head);
    const charset = /;\s*charset\s*=\s*"?([\w-]+)/i.exec(type);
    return new TextDecoder(prolog?.[1] ?? charset?.[1]).decode(bytes);
  }
}

/** The text of the SVG at `target`; undefined for another kind. Rejects when it cannot be read. */
async function read(target: URL): Promise<string | undefined> {
  if (target.protocol === "data:") {
    if (!SVG.test(target.href)) return undefined;
    // Read here: `fetch` would need `data:` in `connect-src`.
    const [file = ""] = target.href.split("#", 1);
    const comma = file.indexOf(",");
    const type = file.slice(0, comma);
    // The url holds ASCII only. A `%` that starts no escape stays, as the browser keeps it.
    const body = file
      .slice(comma + 1)
      .replace(/%([\da-f]{2})/gi, (_, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      );
    const binary = /;\s*base64$/i.test(type) ? atob(body) : body;
    return decode(
      Uint8Array.from(binary, (byte) => byte.charCodeAt(0)),
      type,
    );
  }
  const answer = await fetch(target.href, { cache: "force-cache" });
  const type = answer.headers.get("content-type") ?? "";
  if (answer.ok && /^\s*image\/svg\+xml/i.test(type)) {
    return decode(await answer.arrayBuffer(), type);
  }
  await answer.body?.cancel();
  if (answer.ok) return undefined;
  throw new GwenError(RendererErrorCodes.IMAGE_LOAD_FAILED, `HTTP ${answer.status}`);
}

/** `text` with a size in its root; undefined when the root already says one. */
function sized(text: string): string | undefined {
  const file = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = file.documentElement;
  if (!(root instanceof SVGElement)) return undefined;
  if (["width", "height"].some((side) => LENGTH.test(root.getAttribute(side) ?? ""))) {
    return undefined;
  }
  const box = (root.getAttribute("viewBox") ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const [, , w = 0, h = 0] = box;
  const usable = box.length === 4 && box.every(Number.isFinite) && w > 0 && h > 0;
  const whole = (side: number): string => `${Math.max(1, Math.round(side))}`;
  root.setAttribute("width", whole(usable ? w : 300));
  root.setAttribute("height", whole(usable ? h : 150));
  // The whole `viewBox` fills the size, whatever the rounding.
  root.setAttribute("preserveAspectRatio", "none");
  root.style.removeProperty("width");
  root.style.removeProperty("height");
  // The root alone: the prolog of the file may name an encoding the `data:` url does not have.
  return new XMLSerializer().serializeToString(root);
}

/** Writes a size in the SVG `image` shows, when its root says none. */
async function repair(image: HTMLImageElement, target: URL, url: string): Promise<void> {
  let svg = SVG.test(target.href);
  let text: string | undefined;
  try {
    const source = await read(target);
    if (source === undefined) return;
    svg = true;
    text = sized(source);
    if (text === undefined) return;
    // Without this, Firefox answers `decode()` for the file it already shows.
    image.removeAttribute("src");
    image.src = `data:image/svg+xml,${encodeURIComponent(text)}${target.hash}`;
    await image.decode();
  } catch (cause) {
    // With no extension and no answer, nobody knows it is an SVG.
    if (!svg) return;
    const why = text
      ? "its root says no `width` and no `height`, and the `data:` url with a size is refused"
      : "its root cannot be read";
    throw new GwenError(
      RendererErrorCodes.IMAGE_LOAD_FAILED,
      `The picture "${nameOf(url)}" cannot be loaded: it is an SVG and ${why}.`,
      {
        cause,
        hint: __GWEN_DEV__
          ? "Write `width` and `height` in the root of the SVG, not 300 wide nor 150 tall. Else allow the file in `connect-src` and `data:` in `img-src`."
          : undefined,
      },
    );
  }
}

/** After the first `decode()` of `image`: repairs an SVG with no size, then refuses a size of 0. */
export async function checkSize(image: HTMLImageElement, target: URL, url: string): Promise<void> {
  // What a browser gives a file with no size: 300 wide or 150 tall.
  if ((image.naturalWidth === 300 || image.naturalHeight === 150) && !BITMAP.test(target.href)) {
    await repair(image, target, url);
  }
  if (image.naturalWidth === 0 || image.naturalHeight === 0) {
    throw new GwenError(
      RendererErrorCodes.IMAGE_LOAD_FAILED,
      `The picture "${nameOf(url)}" cannot be loaded: its size is 0.`,
    );
  }
}
