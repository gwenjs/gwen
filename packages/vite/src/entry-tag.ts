/** The entry tag of a page, and the one address of the entry. */
import * as path from "node:path";
import { RESOLVED_ENTRY_ID } from "./entry-gen.js";

export const GWEN_ENTRY_ID = "/@gwenjs/gwen-entry";

const SPACE = " \t\n\f\r";

/** Elements whose content is text: a tag written there is not a tag of the page. */
const TEXT_ELEMENTS: ReadonlySet<string> = new Set(
  "script style textarea title xmp iframe noembed noframes noscript".split(" "),
);

/** The start or end tag at the `<` of `at`, and the index after its `>`. */
function readTag(html: string, at: number) {
  const closing = html.charAt(at + 1) === "/";
  let index = at + (closing ? 2 : 1);
  const skip = (chars: string): void => {
    while (index < html.length && chars.includes(html.charAt(index))) index++;
  };
  const until = (stops: string): string => {
    const start = index;
    while (index < html.length && !stops.includes(html.charAt(index))) index++;
    return html.slice(start, index);
  };
  const name = until(`${SPACE}/>`).toLowerCase();
  const attributes = new Map<string, string>();
  for (;;) {
    skip(`${SPACE}/`);
    if (index >= html.length || html.charAt(index) === ">") break;
    // The first character belongs to the name, even a `=`.
    const first = html.charAt(index++);
    const key = (first + until(`${SPACE}/>=`)).toLowerCase();
    skip(SPACE);
    let value = "";
    if (html.charAt(index) === "=") {
      index++;
      skip(SPACE);
      const quote = html.charAt(index);
      if (quote === '"' || quote === "'") {
        index++;
        value = until(quote);
        index++;
      } else value = until(`${SPACE}>`);
    }
    if (!attributes.has(key)) attributes.set(key, value);
  }
  return { name, closing, attributes, end: index + 1 };
}

/** The index of the end tag of the text element `name`, or the length of the page. */
function endOfText(html: string, name: string, from: number): number {
  for (let at = html.indexOf("</", from); at !== -1; at = html.indexOf("</", at + 2)) {
    const after = at + 2 + name.length;
    const named = html.slice(at + 2, after).toLowerCase() === name;
    if (named && `${SPACE}/>`.includes(html.charAt(after))) return at;
  }
  return html.length;
}

/** The index after `end`, searched from `from`, or the length of the page. */
function past(html: string, end: string, from: number): number {
  const at = html.indexOf(end, from);
  return at === -1 ? html.length : at + end.length;
}

const isLetter = (char: string): boolean => {
  const lower = char.toLowerCase();
  return lower >= "a" && lower <= "z";
};

/** True when a script element of the page loads the entry: not in a comment, a text or a template. */
function hasEntryTag(html: string): boolean {
  let templates = 0;
  let next = 0;
  for (let at = html.indexOf("<"); at !== -1; at = html.indexOf("<", next)) {
    next = at + 1;
    const second = html.charAt(next);
    // `at + 2`, not `at + 4`: `<!-->` is a whole comment.
    if (html.startsWith("<!--", at)) next = past(html, "-->", at + 2);
    else if (isLetter(second) || (second === "/" && isLetter(html.charAt(at + 2)))) {
      const { name, closing, attributes, end } = readTag(html, at);
      next = end;
      if (name === "template") templates += closing ? -1 : 1;
      if (closing) continue;
      // `type` as Vite reads it: it bundles a script of this exact value only.
      const module = name === "script" && attributes.get("type") === "module";
      if (module && templates <= 0 && attributes.get("src") === GWEN_ENTRY_ID) return true;
      if (TEXT_ELEMENTS.has(name)) next = endOfText(html, name, end);
    } else if (second === "!" || second === "?" || second === "/") next = past(html, ">", at);
  }
  return false;
}

/**
 * The page with the entry tag, added at the very end when the page has none: no comment and no
 * script can hold it there, and the text of the page is not changed.
 */
export function withEntryTag(html: string): string {
  if (hasEntryTag(html)) return html;
  return `${html}<script type="module" src="${GWEN_ENTRY_ID}"></script>\n`;
}

/**
 * What `entryModuleId` reads of a Vite environment. Structural: one TypeScript program can hold two
 * Vite installs, and the `Environment` classes of the two are not assignable to each other.
 */
type EntryEnvironment =
  | { readonly mode: "build" | "scan" | "unknown" }
  | {
      readonly mode: "dev";
      readonly moduleGraph: {
        ensureEntryFromUrl(url: string, setIsSelfAccepting: boolean): Promise<unknown>;
      };
    };

/**
 * The id of the entry for one `resolveId`. In dev, an import of a file gets the public id: its
 * address is then the one of the tag, so the browser runs one module. The module graph first takes
 * that address with the virtual id, as a request of the browser does: HMR reads the entry by it.
 */
export async function entryModuleId(
  environment: EntryEnvironment,
  importer: string | undefined,
  root: string,
): Promise<string> {
  // Vite resolves a request of the browser with no importer, or with its default one: `index.html`.
  if (environment.mode !== "dev" || importer === undefined) return RESOLVED_ENTRY_ID;
  if (path.resolve(importer) === path.resolve(root, "index.html")) return RESOLVED_ENTRY_ID;
  await environment.moduleGraph.ensureEntryFromUrl(GWEN_ENTRY_ID, false);
  return GWEN_ENTRY_ID;
}
