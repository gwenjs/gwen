/**
 * @file The peers a kit misses, as data. Reads `package.json` files only, and imports no kit.
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { satisfies, validRange } from "semver";
import { isRecord } from "./kit-validators";
import { FRAMEWORK_PACKAGES } from "./package-framework";
import { choseCopy, type GameFolder } from "./package-overrides";

/** One peer of one kit that the game misses or gets wrong. */
export interface PackageIssue {
  /** Name of the peer. */
  readonly package: string;
  /** Name of the kit that has it in `peerDependencies`. */
  readonly askedBy: string;
  /** Range the kit writes for it. */
  readonly range?: string;
  /** What `peerDependenciesMeta` of the kit says. */
  readonly optional: boolean;
  /** Never set by `readPackageIssues`. */
  readonly at?: string;
  readonly problem:
    | { readonly kind: "missing" }
    | { readonly kind: "not-installed"; readonly listed: string }
    /** `chosen`: the game named that copy itself, so it is no error. */
    | { readonly kind: "range"; readonly installed: string; readonly chosen?: true }
    | {
        readonly kind: "copies";
        readonly copies: readonly { version: string; dir: string }[];
      };
}

interface Found {
  /** Real path of the package folder. */
  readonly dir: string;
  readonly manifest: Record<string, unknown>;
}

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

/** `value` when it is a JSON object, or an empty one. */
function record(value: unknown): Record<string, unknown> {
  return isRecord(value) && !Array.isArray(value) ? value : {};
}

/** The manifest of `dir`, or `undefined` when it has none that is a JSON object. */
function readManifest(dir: string): Record<string, unknown> | undefined {
  try {
    const json: unknown = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
    return isRecord(json) && !Array.isArray(json) ? json : undefined;
  } catch {
    return undefined;
  }
}

/** `from` and every folder above it, nearest first. */
function foldersUp(from: string): string[] {
  const parent = path.dirname(from);
  return parent === from ? [from] : [from, ...foldersUp(parent)];
}

function isWorkspaceRoot(dir: string): boolean {
  if (existsSync(path.join(dir, "pnpm-workspace.yaml"))) return true;
  return readManifest(dir)?.["workspaces"] !== undefined;
}

/** The real path of `root`, or its absolute path when it does not exist. */
function gameFolder(root: string): string {
  return existsSync(root) ? realpathSync(root) : path.resolve(root);
}

/**
 * The game first, then each folder above up to the root of its workspace, nearest first, nothing
 * above it. With no workspace, the folder of the game only. A symbolic link is followed. It does
 * not check that the workspace lists the game.
 */
export function gameFolders(root: string): string[] {
  const folders = foldersUp(gameFolder(root));
  const top = folders.findIndex(isWorkspaceRoot);
  return folders.slice(0, top === -1 ? 1 : top + 1);
}

/**
 * The packages that a game lists, name to spec.
 *
 * Reads each dependency field of the `package.json` of the game, and of each one above it up to the
 * root of its workspace. The nearest manifest wins. With no workspace, the manifest of the game
 * only. Never throws.
 *
 * @param root - Folder of the game, with or without a `package.json`. A symbolic link is followed
 *   before the folders above are read.
 */
export function readListedPackages(root: string): ReadonlyMap<string, string> {
  const listed = new Map<string, string>();
  for (const dir of gameFolders(root)) {
    const manifest = readManifest(dir);
    for (const field of DEPENDENCY_FIELDS) {
      for (const [name, spec] of Object.entries(record(manifest?.[field]))) {
        if (typeof spec === "string" && !listed.has(name)) listed.set(name, spec);
      }
    }
  }
  return listed;
}

/** `name` as Node finds it from `from`: in the first `node_modules` up that holds it. */
function findPackage(from: string, name: string): Found | undefined {
  for (const folder of foldersUp(from)) {
    const dir = path.join(folder, "node_modules", name);
    if (!existsSync(path.join(dir, "package.json"))) continue;
    const manifest = readManifest(dir);
    return manifest && { dir: realpathSync(dir), manifest };
  }
  return undefined;
}

function isPlugin(name: string, copies: readonly (Found | undefined)[]): boolean {
  if (FRAMEWORK_PACKAGES.includes(name)) return false;
  return copies.some((copy) => Object.hasOwn(record(copy?.manifest["exports"]), "./module"));
}

function versionOf({ manifest }: Found): string {
  const version = manifest["version"];
  return typeof version === "string" ? version : "";
}

/** The one problem of a peer: missing, then not installed, then copies, then range. */
function problemOf(
  name: string,
  range: string | undefined,
  listed: string | undefined,
  game: Found | undefined,
  kit: Found | undefined,
): PackageIssue["problem"] | undefined {
  const plugin = isPlugin(name, [game, kit]);
  // A peer that is not a plugin is reported only when the kit cannot find it.
  if (!plugin && kit) return undefined;
  if (listed === undefined) return { kind: "missing" };
  if (!plugin || !game) return { kind: "not-installed", listed };
  if (kit && kit.dir !== game.dir) {
    const copies = [game, kit].map((copy) => ({ version: versionOf(copy), dir: copy.dir }));
    return { kind: "copies", copies };
  }
  // `workspace:^` and the like are not semver: not judged.
  if (range === undefined || validRange(range) === null) return undefined;
  const installed = versionOf(game);
  if (satisfies(installed, range, { includePrerelease: true })) return undefined;
  return { kind: "range", installed };
}

function kitIssues(
  askedBy: string,
  kit: Found,
  game: string,
  listed: ReadonlyMap<string, string>,
  folders: readonly GameFolder[],
): PackageIssue[] {
  const meta = record(kit.manifest["peerDependenciesMeta"]);
  return Object.entries(record(kit.manifest["peerDependencies"])).flatMap(([name, spec]) => {
    const range = typeof spec === "string" ? spec : undefined;
    const found = findPackage(game, name);
    const own = listed.get(name);
    let problem = problemOf(name, range, own, found, findPackage(kit.dir, name));
    if (!problem) return [];
    if (problem.kind === "range" && own !== undefined) {
      if (choseCopy(name, askedBy, own, problem.installed, folders))
        problem = { ...problem, chosen: true };
    }
    const optional = record(meta[name])["optional"] === true;
    return [
      { package: name, askedBy, ...(range === undefined ? {} : { range }), optional, problem },
    ];
  });
}

/** By name, the module of a graph that brings each module. */
export type Bringers = ReadonlyMap<string, { readonly broughtBy?: string | undefined }>;

/** A kit from the folder of the module that brings it, then from the game: pnpm hides it there. */
function findKit(game: string, name: string, bringers: Bringers): Found | undefined {
  const by = bringers.get(name)?.broughtBy;
  const from = by === undefined ? undefined : findKit(game, by, bringers);
  return (from && findPackage(from.dir, name)) ?? findPackage(game, name);
}

/**
 * The peers that the kits of a game miss or get wrong.
 *
 * A package is listed when `readListedPackages` has it. A plugin is a package that exports
 * `./module`.
 *
 * Never throws. A kit that is not installed, or whose manifest is not a JSON object, gives no
 * entry. A peer whose manifest is not a JSON object is not found there. A game or workspace
 * manifest that is not a JSON object lists nothing. With no `package.json` and no workspace, the
 * list is empty, unless `kits` names an installed kit: its plugins are then `missing`.
 *
 * @param root - Folder of the game, with or without a `package.json`.
 * @param kits - Names of the kits to read, listed or not. Without it, every listed package whose
 *   manifest has `gwen.type: "kit"`.
 * @returns One entry at most for each peer of each kit. An absent optional peer is in it, with
 *   `optional: true`: the caller decides.
 */
export function readPackageIssues(root: string, kits?: readonly string[]): PackageIssue[] {
  return readIssues(root, new Map(), kits);
}

/** `readPackageIssues` for the modules of a graph, where a module may bring another one. */
export function readIssues(root: string, by: Bringers, kits?: readonly string[]): PackageIssue[] {
  const game = gameFolder(root);
  const listed = readListedPackages(game);
  const folders = gameFolders(game).map((dir) => ({ dir, manifest: readManifest(dir) }));
  return (kits ?? [...listed.keys()]).flatMap((name) => {
    const kit = findKit(game, name, by);
    if (!kit) return [];
    if (kits === undefined && record(kit.manifest["gwen"])["type"] !== "kit") return [];
    return kitIssues(name, kit, game, listed, folders);
  });
}

/** Why the package of an optional slot keeps it empty, and what `gwen add` takes for it. */
export interface SlotPackage {
  readonly issue: PackageIssue;
  /** The kit, or the package when the kit has no npm name. */
  readonly add: string;
}

/**
 * What keeps the optional slot of `askedBy` from loading `name`: it is absent, or a peer of the kit
 * that is wrong. `undefined` when nothing does. An `issue` that is not optional is a required peer,
 * which `readIssues` reports with no slot.
 */
export function readSlotIssue(
  root: string,
  by: Bringers,
  askedBy: string,
  name: string,
): SlotPackage | undefined {
  const game = gameFolder(root);
  const kit = findKit(game, askedBy, by);
  const add = kit ? askedBy : name;
  const peer = readIssues(root, by, [askedBy]).find((each) => each.package === name);
  if (peer !== undefined) {
    const { problem } = peer;
    if (problem.kind === "range" && problem.chosen) return undefined;
    if (!peer.optional || problem.kind === "range" || problem.kind === "copies") {
      return { issue: peer, add };
    }
  }
  const listed = readListedPackages(game).get(name);
  const problem: PackageIssue["problem"] | undefined =
    listed === undefined
      ? { kind: "missing" }
      : problemOf(
          name,
          undefined,
          listed,
          findPackage(game, name),
          findPackage(kit?.dir ?? game, name),
        );
  if (problem?.kind !== "missing" && problem?.kind !== "not-installed") return undefined;
  const range = peer?.range === undefined ? {} : { range: peer.range };
  return { issue: { package: name, askedBy, ...range, optional: true, problem }, add };
}
