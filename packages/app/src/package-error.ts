/** @file `APP:PACKAGE_ISSUES`: which peer of which kit is wrong, and the cure (Node.js only). */

import { existsSync } from "node:fs";
import path from "node:path";
import { GwenError } from "@gwenjs/schema";
import { AppErrorCodes } from "./error-codes";
import { gameFolders, type PackageIssue } from "./package-issues";

const LOCKS = [
  ["pnpm-lock.yaml", "pnpm install"],
  ["yarn.lock", "yarn install"],
  ["bun.lock", "bun install"],
  ["bun.lockb", "bun install"],
] as const;

/** False for an absent optional peer, and for a version out of range that the game chose. */
export function isPackageError({ optional, problem }: PackageIssue): boolean {
  if (problem.kind === "range") return problem.chosen !== true;
  return problem.kind === "copies" || !optional;
}

/** True when Node says it finds no module of a package that `issues` say is absent. */
export function missesPackage(error: unknown, issues: readonly PackageIssue[]): boolean {
  if (!(error instanceof Error) || !("code" in error)) return false;
  if (error.code !== "ERR_MODULE_NOT_FOUND" && error.code !== "MODULE_NOT_FOUND") return false;
  const found = /^Cannot find (?:package|module) '((?:@[^'/]+\/)?[^'/]+)/.exec(error.message)?.[1];
  return issues.some(
    ({ package: name, problem }) =>
      name === found && (problem.kind === "missing" || problem.kind === "not-installed"),
  );
}

/** The install command of the package manager whose lock file is the nearest, `npm` with none. */
function installCommand(root: string): string {
  const found = gameFolders(root).flatMap((dir) =>
    LOCKS.filter(([lock]) => existsSync(path.join(dir, lock))),
  );
  return found[0]?.[1] ?? "npm install";
}

/** What the line of an optional slot holds that the one of a peer does not. */
export interface SlotCure {
  /** What `gwen add` takes. */
  readonly add: string;
  /** The line that turns the slot off, as the game writes it. */
  readonly off: string;
}

/** The peer, the kit that asks for it, and the cure. */
function lineOf(issue: PackageIssue, install: string, slot: SlotCure | undefined): string {
  const { package: name, askedBy, range, problem } = issue;
  const needs = `"${askedBy}" needs "${name}"`;
  const off = slot === undefined ? "" : `, or turn it off with \`${slot.off}\``;
  switch (problem.kind) {
    case "missing":
      return `${needs}, which your package.json does not list: run "gwen add ${slot?.add ?? askedBy}"${off}.`;
    case "not-installed":
      return `${needs}, which is listed but not installed: run "${install}"${off}.`;
    case "range":
      return `"${askedBy}" asks for "${name}" ${range}, and ${problem.installed} is installed: install a version in this range${off}.`;
    case "copies": {
      const copies = problem.copies.map(({ version, dir }) => `${version} in ${dir}`).join(" and ");
      return `"${askedBy}" and your game load two copies of "${name}", ${copies}: keep only one${off}.`;
    }
  }
}

/** One line for each issue of the game in `root`. `slots` holds the issues of optional slots. */
export function packageLines(
  issues: readonly PackageIssue[],
  root: string,
  slots: ReadonlyMap<PackageIssue, SlotCure> = new Map(),
): string {
  const install = installCommand(root);
  return issues.map((issue) => lineOf(issue, install, slots.get(issue))).join("\n");
}

/** A kit misses a peer or gets it wrong. The first line of the message is the first issue. */
export class GwenPackageError extends GwenError {
  readonly packages: readonly PackageIssue[];

  constructor(
    packages: readonly PackageIssue[],
    root: string,
    cause?: unknown,
    slots?: ReadonlyMap<PackageIssue, SlotCure>,
  ) {
    super(AppErrorCodes.PACKAGE_ISSUES, packageLines(packages, root, slots), { cause });
    this.name = "GwenPackageError";
    this.packages = packages;
  }
}
