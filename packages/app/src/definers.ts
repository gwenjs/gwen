/** @file Reads `definers` of the modules (Node.js only). They are data: no `setup` runs. */

import type { AnyGwenModule } from "@gwenjs/kit/module";
import { formatReceived, type GwenConfigIssue, type GwenDefiner } from "@gwenjs/schema";
import { isText } from "./constant-calls";
import { isRecord } from "./kit-validators";
import { FRAMEWORK_PACKAGES } from "./package-framework";

/** Every kind a definer makes: the type refuses a missing or an extra one. */
const MAKES = {
  scene: true,
  actor: true,
  system: true,
  prefab: true,
  query: true,
  component: true,
  layout: true,
  zone: true,
} as const satisfies Record<GwenDefiner["makes"], true>;

const A_KIND = `one of ${Object.keys(MAKES)
  .map((kind) => `"${kind}"`)
  .join(", ")}`;

/** True for a source of GWEN: a package of GWEN with any subpath, `#gwen` or `#gwen/<x>`. */
function isOfGwen(from: string): boolean {
  const names = ["#gwen", ...FRAMEWORK_PACKAGES.filter((name) => name.startsWith("@gwenjs/"))];
  return names.some((name) => from === name || from.startsWith(`${name}/`));
}

/** The wrong fields of an entry, each with what it takes. One field gives one fault. */
function faultsOf(entry: Record<string, unknown>): (readonly [field: string, expected: string])[] {
  const { call, from, makes, takesName, optionsAt } = entry;
  const faults: (readonly [string, string])[] = [];
  if (!isText(call)) faults.push(["call", "the name exported"]);
  if (!isText(from)) faults.push(["from", "the import source"]);
  else if (isOfGwen(from)) {
    faults.push(["from", "a function of the package of the module, never one of GWEN"]);
  }
  if (typeof makes !== "string" || !Object.hasOwn(MAKES, makes)) faults.push(["makes", A_KIND]);
  if (takesName !== undefined && takesName !== true) {
    faults.push(["takesName", "true, or no value"]);
  }
  if (optionsAt !== undefined) {
    if (makes !== "scene") faults.push(["optionsAt", 'no value: it is for "scene" only']);
    else if (typeof optionsAt !== "number" || !Number.isInteger(optionsAt) || optionsAt < 0) {
      faults.push(["optionsAt", "the position of the argument, a whole number from 0"]);
    }
  }
  return faults;
}

function isDefiner(entry: unknown): entry is GwenDefiner {
  return isRecord(entry) && faultsOf(entry).length === 0;
}

/** A definer, the module that declares it, and its position in `definers` of that module. */
export interface DefinerPlace {
  readonly definer: GwenDefiner;
  readonly module: string;
  readonly index: number;
}

/**
 * @param modules - Every module that runs, in setup order, each `meta.name` once.
 * @returns `places`, the entries of the right shape in that order; `issues`, one for each wrong
 *   field, entry or repeated `call` and `from`. With an issue, the setup fails and the definers
 *   are not used.
 */
export function readDefiners(modules: readonly AnyGwenModule[]) {
  const places: DefinerPlace[] = [];
  const issues: GwenConfigIssue[] = [];
  /** `meta.name` of the module that declared each `from` and `call` first. */
  const owners = new Map<string, string>();
  for (const mod of modules) {
    // Typed, and still checked: a module of plain JavaScript gives any value.
    const declared: unknown = mod.definers;
    if (declared === undefined) continue;
    const module = mod.meta.name;
    const at = `${module}.definers`;
    const refuse = (path: string, expected: string, received: string): void => {
      issues.push({ path, expected, received, owner: module });
    };
    if (!Array.isArray(declared)) {
      refuse(at, "a list of definers", formatReceived(declared));
      continue;
    }
    const entries: readonly unknown[] = declared;
    for (const [index, entry] of entries.entries()) {
      const path = `${at}.${index}`;
      if (!isRecord(entry) || Array.isArray(entry)) {
        refuse(path, "an object", formatReceived(entry));
        continue;
      }
      for (const [field, expected] of faultsOf(entry)) {
        refuse(`${path}.${field}`, expected, formatReceived(entry[field]));
      }
      const { call, from } = entry;
      if (isText(call) && isText(from)) {
        // Not a plain concatenation: two pairs can join to the same text.
        const key = JSON.stringify([from, call]);
        const first = owners.get(key);
        if (first === undefined) owners.set(key, module);
        else {
          const pair = `${formatReceived(call)} from ${formatReceived(from)}`;
          const received = `${pair}, already a definer of module "${first}"`;
          refuse(`${path}.call`, 'a "call" and "from" that no other definer has', received);
        }
      }
      if (isDefiner(entry)) places.push({ definer: entry, module, index });
    }
  }
  return { places, issues };
}
