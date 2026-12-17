/**
 * The module graph of one build, as `gwen:features` sees it: the modules still to be read, the
 * uses found so far, and the modules that wait for the end of the scan.
 *
 * The scan is over when every expected module is read or waits. Nothing here uses time: the test
 * is on the sets only. Expected: the entries, the imports of a parsed module, and the imports of
 * a waiting module (found before it is parsed). External imports are never expected.
 */
import type { FeatureUse } from "./names.js";

type Resolve = (uses: readonly FeatureUse[]) => Map<string, boolean>;

export class FeatureGraph {
  /** Feature name to its value, once the scan is over. Empty before, and after a failed build. */
  values: ReadonlyMap<string, boolean> = new Map();
  private readonly uses = new Map<string, readonly FeatureUse[]>();
  private readonly expected = new Set<string>();
  /** Modules that were parsed, or wait in `transform`. */
  private readonly ready = new Set<string>();
  private readonly outside = new Set<string>();
  private wake: (() => void)[] = [];
  private aborted = false;
  private over = false;
  private settled = false;

  /** A new build. `keep` (watch mode) keeps the uses of the last one: a cached module is not read again. */
  start(keep: boolean): void {
    if (!keep) this.uses.clear();
    this.expected.clear();
    this.ready.clear();
    this.outside.clear();
    this.wake = [];
    this.aborted = false;
    this.over = false;
    this.settled = false;
    this.values = new Map();
  }

  /** The build failed: the modules that wait are let go, with no value. */
  abort(): void {
    this.aborted = true;
    this.release();
  }

  /** `id` will be parsed: an entry, known at `buildStart`. */
  expect(id: string): void {
    this.discovered([id]);
  }

  /**
   * Imports of a module, known before it is parsed (it waits) or once it is. Gives back the ones
   * seen for the first time: the caller starts their load, or asks the bundler if they are external.
   */
  discovered(imports: readonly string[]): string[] {
    if (this.over) return [];
    const fresh = imports.filter((id) => !this.outside.has(id) && !this.expected.has(id));
    for (const id of fresh) this.expected.add(id);
    return fresh;
  }

  /** `id` was parsed and imports `imports` (resolved ids). */
  parsed(id: string, imports: readonly string[]): string[] {
    this.ready.add(id);
    const fresh = this.discovered(imports);
    this.check();
    return fresh;
  }

  /** `id` is not in the bundle (an external import): it will never be parsed. */
  external(id: string): void {
    this.outside.add(id);
    if (this.expected.delete(id)) this.check();
  }

  /** Keeps the uses of one module. */
  record(id: string, uses: readonly FeatureUse[]): void {
    if (uses.length === 0) this.uses.delete(id);
    else this.uses.set(id, uses);
  }

  /**
   * Waits for the end of the scan, then gives the value of every feature.
   * `undefined` when the build failed meanwhile: its error is already reported.
   */
  async settle(id: string, resolve: Resolve): Promise<ReadonlyMap<string, boolean> | undefined> {
    if (!this.over && !this.aborted) {
      this.ready.add(id);
      const released = new Promise<void>((done) => this.wake.push(done));
      this.check();
      await released;
    }
    if (this.aborted) return undefined;
    this.finish(resolve);
    return this.values;
  }

  /** Computes the values from the uses found, once. */
  finish(resolve: Resolve): void {
    if (this.settled) return;
    this.values = resolve([...this.uses.values()].flat());
    this.settled = true;
  }

  private check(): void {
    if (this.over || this.expected.size === 0) return;
    for (const id of this.expected) if (!this.ready.has(id)) return;
    this.over = true;
    this.release();
  }

  private release(): void {
    for (const done of this.wake) done();
    this.wake = [];
  }
}
