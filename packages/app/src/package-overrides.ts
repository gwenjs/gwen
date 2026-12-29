/** @file Whether the game named a copy of a peer itself. No dependency reads YAML: by line. */

import { readFileSync } from "node:fs";
import path from "node:path";
import { satisfies, validRange } from "semver";
import { isRecord } from "./kit-validators";

/** One folder of the game or above it, and its `package.json`. */
export interface GameFolder {
  readonly dir: string;
  readonly manifest: Record<string, unknown> | undefined;
}

/**
 * True when `spec` is a path, an address or a dist-tag other than `latest`, or a range that
 * `installed` is out of: only an override installs such a version.
 */
function specChooses(spec: string, installed: string): boolean {
  if (/^(catalog|npm):/.test(spec) || spec === "latest") return false;
  return validRange(spec) === null || !satisfies(installed, spec, { includePrerelease: true });
}

/** The keys under `overrides:` of the `pnpm-workspace.yaml` of `dir`. */
function yamlKeys(dir: string): string[] {
  let lines: string[];
  try {
    lines = readFileSync(path.join(dir, "pnpm-workspace.yaml"), "utf8").split(/\r?\n/);
  } catch {
    return [];
  }
  const start = lines.findIndex((line) => /^overrides:\s*(#.*)?$/.test(line));
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^[^\s#]/.test(line));
  return rest.slice(0, end === -1 ? rest.length : end).flatMap((line) => {
    const hit = /^\s+(?:"([^"]+)"|'([^']+)'|([^\s#'"][^:]*)):(\s|$)/.exec(line);
    const key = hit?.[1] ?? hit?.[2] ?? hit?.[3];
    return key === undefined ? [] : [key];
  });
}

/** Each key of an override record as one `a>b` chain. A nested record of npm is flattened. */
function chains(overrides: unknown, parent = ""): string[] {
  if (!isRecord(overrides)) return [];
  return Object.entries(overrides).flatMap(([key, value]) => {
    const chain = key === "." ? parent : parent === "" ? key : `${parent}>${key}`;
    return isRecord(value) ? chains(value, chain) : [chain];
  });
}

/** True when `chain` overrides `name`, with no parent but one of `parents`. */
function replaces(chain: string, name: string, parents: readonly unknown[]): boolean {
  // `a>b` of pnpm, `a/b` of yarn. A `>` after `@`, a space or `|` belongs to a range.
  const names = chain
    .split(/(?<![ |@])>/)
    .flatMap((part) => part.match(/(@[^/]+\/)?[^/]+/g) ?? [])
    .map((each) => each.replace(/(?<=.)@.*$/, ""));
  return names.pop() === name && names.every((parent) => parents.includes(parent));
}

/**
 * True when the game named the installed copy of `name`: by the `spec` it lists it with, or by an
 * override of one of its `folders`, for the game or for the kit `askedBy`.
 */
export function choseCopy(
  name: string,
  askedBy: string,
  spec: string,
  installed: string,
  folders: readonly GameFolder[],
): boolean {
  const parents = ["**", askedBy, folders[0]?.manifest?.["name"]];
  return (
    specChooses(spec, installed) ||
    folders.some(({ dir, manifest }) => {
      const pnpm = manifest?.["pnpm"];
      const records = [manifest?.["overrides"], manifest?.["resolutions"]];
      if (isRecord(pnpm)) records.push(pnpm["overrides"]);
      const keys = [...records.flatMap((each) => chains(each)), ...yamlKeys(dir)];
      return keys.some((chain) => replaces(chain, name, parents));
    })
  );
}
