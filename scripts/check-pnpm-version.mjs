// packageManager of the root package.json is the one pnpm version: every other text under .github is refused.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const PINNED = /^pnpm@(\d+\.\d+\.\d+)$/;
// A `#` opens a comment at the start of a line or after a blank, outside a quoted text.
const COMMENT = /("[^"]*"|'[^']*')|(^|\s)#.*$/g;
const COMMAND = /(?<![\w/-])pnpm@([^\s"';,&|)]+)/g;
const VALUE = String.raw`["']?\s*:\s*("[^"]*"|'[^']*'|\$\{\{.*?\}\}|[^,}]*)`;
const KEY = String.raw`(?:^\s*(?:-\s+)?|[{,]\s*)["']?`;
const INPUT = new RegExp(`${KEY}pnpm-version${VALUE}`, "g");
const VERSION = new RegExp(`${KEY}version${VALUE}`, "g");

const column = (line) => line.search(/[^\s-]/);
const values = (line, key) =>
  [...line.matchAll(key)].map((match) => match[1].trim().replace(/^(["'])(.*)\1$/, "$2"));

/** The `version` texts in the `with` of the step whose `uses` is on line `at`. */
function setupVersions(lines, at) {
  const keys = column(lines[at]);
  const dash = (line) => /^\s*-/.test(line) && line.indexOf("-") < keys;
  let index = at;
  while (index > 0 && !dash(lines[index])) index -= 1;
  const end = lines[index].indexOf("-");
  const found = [];
  let inWith = false;
  do {
    const line = lines[index];
    if (line.trim()) {
      if (column(line) <= keys) inWith = /^[\s-]*["']?with["']?\s*:/.test(line);
      if (inWith) found.push(...values(line, VERSION));
    }
    index += 1;
  } while (index < lines.length && (!lines[index].trim() || lines[index].search(/\S/) > end));
  return found;
}

/** Every text that a YAML file gives as a pnpm version. */
function givenVersions(text) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(COMMENT, (match, quoted) => quoted ?? ""));
  return lines.flatMap((line, at) => [
    ...values(line, INPUT),
    ...[...line.matchAll(COMMAND)].map((match) => match[1]),
    ...(/\buses["']?\s*:\s*["']?pnpm\/action-setup@/.test(line) ? setupVersions(lines, at) : []),
  ]);
}

function yamlFiles(folder) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.ya?ml$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/** One finding per file that does not agree with `packageManager` of `<root>/package.json`. */
export function checkPnpmVersion(root) {
  const { packageManager } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const pinned = PINNED.exec(packageManager ?? "")?.[1];
  if (!pinned) {
    return [
      `package.json: packageManager must be "pnpm@X.Y.Z", got ${JSON.stringify(packageManager)}`,
    ];
  }
  return yamlFiles(join(root, ".github")).flatMap((file) => {
    const other = givenVersions(readFileSync(file, "utf8")).filter((given) => given !== pinned);
    if (other.length === 0) return [];
    const texts = other.map((given) => JSON.stringify(given)).join(", ");
    return [`${relative(root, file)}: gives pnpm ${texts}, packageManager says "${pinned}"`];
  });
}
