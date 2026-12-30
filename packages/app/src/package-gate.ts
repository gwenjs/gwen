/** @file The check of the packages of the kits, before any `setup` (Node.js only). */

import type { LoadedModule } from "./module-prepare";
import { GwenPackageError, isPackageError } from "./package-error";
import { readIssues, type Bringers, type PackageIssue } from "./package-issues";

/** The check of the packages of one `GwenApp`. */
export class PackageGate {
  private _read: PackageIssue[] = [];

  /** The issues let through because the game named the copy. A fresh array. */
  get chosen(): PackageIssue[] {
    return this._read.filter(({ problem }) => problem.kind === "range" && problem.chosen === true);
  }

  /** The kits the game lists. Runs before a local module or a slot loads. */
  checkListed(root: string): void {
    this._read = [];
    this.check(root, readIssues(root, new Map()));
  }

  /** The modules of the graph that bring modules: a kit of a kit, a kit with no `gwen.type`. */
  checkBrought(root: string, graph: { loaded: readonly LoadedModule[]; authors: Bringers }): void {
    const done = new Set(this._read.map((issue) => issue.askedBy));
    const names = graph.loaded.flatMap(({ mod }) =>
      mod.modules === undefined || done.has(mod.meta.name) ? [] : [mod.meta.name],
    );
    this.check(root, readIssues(root, graph.authors, [...new Set(names)]));
  }

  private check(root: string, issues: readonly PackageIssue[]): void {
    const errors = issues.filter(isPackageError);
    if (errors.length > 0) throw new GwenPackageError(errors, root);
    this._read.push(...issues);
  }
}
