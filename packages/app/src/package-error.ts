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

/**
 * True when `error` is the one of Node for a module it does not find, and that module is of a
 * package that `issues` say is absent.
 */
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

/** The peer, the kit that asks for it, and the cure. */
function lineOf(issue: PackageIssue, install: string): string {
  const { package: name, askedBy, range, problem } = issue;
  const needs = `"${askedBy}" needs "${name}"`;
  switch (problem.kind) {
    case "missing":
      return `${needs}, which your package.json does not list: run "gwen add ${askedBy}".`;
    case "not-installed":
      return `${needs}, which is listed but not installed: run "${install}".`;
    case "range":
      return `"${askedBy}" asks for "${name}" ${range}, and ${problem.installed} is installed: install a version in this range.`;
    case "copies": {
      const copies = problem.copies.map(({ version, dir }) => `${version} in ${dir}`).join(" and ");
      return `"${askedBy}" and your game load two copies of "${name}", ${copies}: keep only one.`;
    }
  }
}

/** One line for each issue of the game in `root`. */
export function packageLines(issues: readonly PackageIssue[], root: string): string {
  const install = installCommand(root);
  return issues.map((issue) => lineOf(issue, install)).join("\n");
}

/** A kit misses a peer or gets it wrong. The first line of the message is the first issue. */
export class GwenPackageError extends GwenError {
  readonly packages: readonly PackageIssue[];

  constructor(packages: readonly PackageIssue[], root: string, cause?: unknown) {
    super(AppErrorCodes.PACKAGE_ISSUES, packageLines(packages, root), { cause });
    this.name = "GwenPackageError";
    this.packages = packages;
  }
}
