/**
 * @file Reads `constantCalls` of the modules (Node.js only). The rules are data: no `setup` runs
 * to read them, and nothing here calls their `check`.
 */

import type { AnyGwenModule } from "@gwenjs/kit/module";
import { formatReceived, type GwenConfigIssue, type GwenConstantCall } from "@gwenjs/schema";
import { isRecord, isTransformName } from "./kit-validators";

type Field = readonly [field: string, expected: string, accepts: (value: unknown) => boolean];

export function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/** The name rule of a source transform, `gwen:` reserved. */
function isRuleName(value: unknown): value is string {
  return typeof value === "string" && isTransformName(value) && !value.startsWith("gwen:");
}

const FIELDS: readonly Field[] = [
  ["name", '"<namespace>:<rule>" in lower case, with a namespace other than "gwen"', isRuleName],
  ["call", "the name exported", isText],
  ["from", "the import source", isText],
  [
    "argument",
    "the position of the argument, a whole number from 0",
    (value) => typeof value === "number" && Number.isInteger(value) && value >= 0,
  ],
  [
    "check",
    "a function, or no value",
    (value) => value === undefined || typeof value === "function",
  ],
];

/**
 * @param modules - Every module that runs, in setup order, each `meta.name` once.
 * @returns `rules`, the entries of the right shape in that order; `issues`, one for each wrong
 *   field, entry or repeated name. With an issue, the setup fails and the rules are not used.
 */
export function readConstantCalls(modules: readonly AnyGwenModule[]) {
  const rules: GwenConstantCall[] = [];
  const issues: GwenConfigIssue[] = [];
  /** `meta.name` of the module that gave each rule name first. */
  const owners = new Map<string, string>();
  for (const mod of modules) {
    // Typed, and still checked: a module of plain JavaScript gives any value.
    const declared: unknown = mod.constantCalls;
    if (declared === undefined) continue;
    const module = mod.meta.name;
    const at = `${module}.constantCalls`;
    const refuse = (path: string, expected: string, received: string): void => {
      issues.push({ path, expected, received, owner: module });
    };
    if (!Array.isArray(declared)) {
      refuse(at, "a list of rules", formatReceived(declared));
      continue;
    }
    const entries: readonly unknown[] = declared;
    for (const [index, entry] of entries.entries()) {
      const path = `${at}.${index}`;
      if (!isRecord(entry) || Array.isArray(entry)) {
        refuse(path, "an object", formatReceived(entry));
        continue;
      }
      for (const [field, expected, accepts] of FIELDS) {
        const value = entry[field];
        if (!accepts(value)) refuse(`${path}.${field}`, expected, formatReceived(value));
      }
      const name = entry["name"];
      if (isRuleName(name)) {
        const first = owners.get(name);
        if (first === undefined) owners.set(name, module);
        else {
          const received = `${formatReceived(name)}, already a rule of module "${first}"`;
          refuse(`${path}.name`, "a name that no other rule has", received);
        }
      }
      if (isRule(entry)) rules.push(entry);
    }
  }
  return { rules, issues };
}

function isRule(entry: unknown): entry is GwenConstantCall {
  return isRecord(entry) && FIELDS.every(([field, , accepts]) => accepts(entry[field]));
}
