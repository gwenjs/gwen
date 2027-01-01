/** @file An SVG that says no size: browsers size it each their own way, so one is written in it. */
import { GwenError } from "@gwenjs/schema";
import { RendererErrorCodes } from "./errors.generated.js";

/** Urls that name their kind, before `?` or `#`. */
const BITMAP = /^data:image\/(?!svg)|^(?!data:)[^?#]*\.(png|jpe?g|webp|gif|avif)(?=[?#]|$)/i;
const SVG = /^data:image\/svg\+xml|^(?!data:)[^?#]*\.svg(?=[?#]|$)/i;
/** A number and its unit: not `%`, not `auto`. */
const LENGTH = /^\s*\+?(\d*\.)?\d+(e[+-]?\d+)?[a-z]*\s*$/i;

/** The text of the SVG at `target`; undefined for another kind. Rejects when it cannot be read. */
async function read(target: URL): Promise<string | undefined> {
  if (target.protocol === "data:") {
    if (!SVG.test(target.href)) return undefined;
    // Read here: `fetch` would need `data:` in `connect-src`.
    const [file = ""] = target.href.split("#", 1);
    const comma = file.indexOf(",");
    // A `%` that starts no escape stays, as the browser keeps it.
    const body = decodeURIComponent(file.slice(comma + 1).replace(/%(?![\da-f]{2})/gi, "%25"));
    if (!/;\s*base64$/i.test(file.slice(0, comma))) return body;
    return new TextDecoder().decode(Uint8Array.from(atob(body), (byte) => byte.charCodeAt(0)));
  }
  const answer = await fetch(target.href, { cache: "force-cache" });
  const svg = /^\s*image\/svg\+xml/i.test(answer.headers.get("content-type") ?? "");
  if (answer.ok && svg) return answer.text();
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
  return new XMLSerializer().serializeToString(file);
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
      `The picture "${url}" cannot be loaded: it is an SVG and ${why}.`,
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
      `The picture "${url}" cannot be loaded: its size is 0.`,
    );
  }
}
