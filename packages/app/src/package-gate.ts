/** @file The check of the packages of the kits, before any `setup` (Node.js only). */

import type { LoadedModule } from "./module-prepare";
import { GwenPackageError, isPackageError, type SlotCure } from "./package-error";
import { readIssues, type Bringers, type PackageIssue } from "./package-issues";

/** An optional slot that is on and that its package keeps empty. */
export interface RefusedSlot extends SlotCure {
  readonly issue: PackageIssue;
}

/** The check of the packages of one `GwenApp`. */
export class PackageGate {
  private _root = "";
  private _read: PackageIssue[] = [];
  private readonly _throws: boolean;

  /** @param throws - `false` for `inspect`, which lists the errors. */
  constructor(throws = true) {
    this._throws = throws;
  }

  /** The issues let through because the game named the copy. A fresh array. */
  get chosen(): PackageIssue[] {
    return this._read.filter(({ problem }) => problem.kind === "range" && problem.chosen === true);
  }

  /** The errors and {@link chosen}, one for each kit and package: a slot wins over its peer. */
  list(slots: readonly RefusedSlot[]): PackageIssue[] {
    const all = [...slots.map(({ issue }) => issue), ...this._read.filter(isPackageError)];
    all.push(...this.chosen);
    const first = (issue: PackageIssue) =>
      all.findIndex((each) => each.askedBy === issue.askedBy && each.package === issue.package);
    return all.filter((issue, at) => first(issue) === at);
  }

  /** The folder of the game, set by {@link checkListed}. */
  get root(): string {
    return this._root;
  }

  /**
   * For the `catch` of a module that does not load: an error of an optional peer that waits wins
   * over its error, and so do `slots`, the slots that are on with a wrong package.
   */
  readonly failed = (error: unknown, slots: readonly RefusedSlot[] = []): never => {
    this.check(slots);
    throw error;
  };

  /**
   * The kits the game lists. Runs before a local module or a slot loads, and stops for a required
   * peer. An error of an optional peer waits: the graph says whether a slot of it is on.
   */
  checkListed(root: string): void {
    this._root = root;
    this._read = readIssues(root, new Map());
    if (this._read.some((issue) => !issue.optional && isPackageError(issue))) this.check();
  }

  /** The modules of the graph that bring modules: a kit of a kit, a kit with no `gwen.type`. */
  checkBrought(
    root: string,
    graph: {
      loaded: readonly LoadedModule[];
      authors: Bringers;
      refused: readonly RefusedSlot[];
    },
  ): void {
    const done = new Set(this._read.map((issue) => issue.askedBy));
    const names = graph.loaded.flatMap(({ mod }) =>
      mod.modules === undefined || done.has(mod.meta.name) ? [] : [mod.meta.name],
    );
    this._read.push(...readIssues(root, graph.authors, [...new Set(names)]));
    this.check(graph.refused);
  }

  /** Throws the errors read so far. The one of a `slots` entry replaces the one of its peer. */
  private check(slots: readonly RefusedSlot[] = []): void {
    const inSlot = ({ askedBy, package: name }: PackageIssue) =>
      slots.some(({ issue }) => issue.askedBy === askedBy && issue.package === name);
    const errors = [
      ...this._read.filter((issue) => isPackageError(issue) && !inSlot(issue)),
      ...slots.map(({ issue }) => issue),
    ];
    if (!this._throws || errors.length === 0) return;
    const cures = new Map(slots.map(({ issue, add, off }) => [issue, { add, off }]));
    throw new GwenPackageError(errors, this._root, undefined, cures);
  }
}
