/** @file The name of a picture in a message: a `data:` url is as long as its file. */
import type { AssetRef } from "@gwenjs/schema";

/** {@link getPictureName} of a url, for the loader, which keeps urls. */
export function nameOf(url: string): string {
  if (!/^data:/i.test(url)) return url;
  // FNV-1a, 32 bits, over every UTF-16 unit.
  let hash = 0x811c9dc5;
  for (let at = 0; at < url.length; at++) {
    hash = Math.imul(hash ^ url.charCodeAt(at), 0x01000193);
  }
  const print = (hash & 0xffffff).toString(16).padStart(6, "0");
  const type = /^data:([\w.+-]+\/[\w.+-]+)(?=[;,])[^,]*,/i.exec(url)?.[1] ?? "";
  return `data:${type.length > 100 ? "" : type} (${url.length} characters, ${print})`;
}

/**
 * The url of `ref`, short enough for a message of a renderer. A url that is not `data:` is returned
 * as it is.
 *
 * A `data:` url holds its whole file. Its name is the media type it says, with no parameter, its
 * length, and six hexadecimal digits from all its characters:
 * `data:image/svg+xml (1204 characters, 3f9a1c)`. With no comma, no type, or a type that is not a
 * plain `word/word` of at most 100 characters: `data: (1204 characters, 3f9a1c)`.
 *
 * The same url has the same name at each start and in each browser. It is a name to read, not a
 * key: two urls can have the same six digits. It needs no engine and no DOM, and throws nothing.
 *
 * @example
 * ```ts
 * import { getPictureName } from '@gwenjs/renderer-core'
 * import type { AssetRef } from '@gwenjs/schema'
 *
 * function refuse(ref: AssetRef<'image'>, why: string): string {
 *   return `The picture "${getPictureName(ref)}" cannot be drawn: ${why}.`
 * }
 * ```
 */
export function getPictureName(ref: AssetRef<"image">): string {
  return nameOf(ref.url);
}
