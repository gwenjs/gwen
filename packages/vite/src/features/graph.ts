/**
 * The module graph of one build, as `gwen:features` sees it: which modules are still to be
 * read, the uses found so far, and the modules that wait for the end of the scan.
 *
 * The scan is over when every module a parsed module imports is parsed too, except the ones
 * that wait and the external ones. Nothing here uses time: the test is on the sets only.
 */
import type { FeatureUse } from "./names.js";

type Resolve = (uses: readonly FeatureUse[]) => Map<string, boolean>;

export class FeatureGraph {
  /** Feature name to its value, once the scan is over. Empty before, and after a failed build. */
  values: ReadonlyMap<string, boolean> = new Map();
  private readonly uses = new Map<string, readonly FeatureUse[]>();
  private readonly expected = new Set<string>();
  private readonly done = new Set<string>();
  private readonly waiting = new Set<string>();
  private readonly outside = new Set<string>();
  private wake: (() => void)[] = [];
  private aborted = false;
  private over = false;
  private settled = false;

  /**
   * A new build. `keep` (watch mode) keeps the uses of the last build: a rebuild does not read
   * a cached module again.
   */
  start(keep: boolean): void {
    if (!keep) this.uses.clear();
    this.expected.clear();
    this.done.clear();
    this.waiting.clear();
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
    for (const done of this.wake) done();
    this.wake = [];
  }

  /** `id` will be parsed: an entry, known at `buildStart`. */
  expect(id: string): void {
    if (!this.over && !this.outside.has(id)) this.expected.add(id);
  }

  /**
   * `id` was parsed and imports `imports` (resolved ids). Gives back the imports seen for the
   * first time: the caller asks the bundler which of them are external.
   */
  parsed(id: string, imports: readonly string[]): string[] {
    this.done.add(id);
    const fresh = this.discovered(imports);
    this.check();
    return fresh;
  }

  /**
   * Modules that a module imports, known before it is parsed (it waits in `transform`). Gives
   * back the ones seen for the first time: the caller starts their load.
   */
  discovered(imports: readonly string[]): string[] {
    const fresh: string[] = [];
    if (this.over) return fresh;
    for (const dependency of imports) {
      if (this.outside.has(dependency) || this.expected.has(dependency)) continue;
      this.expected.add(dependency);
      fresh.push(dependency);
    }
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
      this.waiting.add(id);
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
    for (const id of this.expected) {
      if (!this.done.has(id) && !this.waiting.has(id)) return;
    }
    this.over = true;
    for (const done of this.wake) done();
    this.wake = [];
  }
}
