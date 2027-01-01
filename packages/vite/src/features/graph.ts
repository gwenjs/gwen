/**
 * The module graph of one build, as `gwen:features` sees it: the modules still to be read, the
 * uses found so far and their links (`live.ts`), and the modules that wait for the end of the scan.
 *
 * The scan is over when every expected module is read or waits. That test is on the sets only.
 * Time has one use: a scan that makes no progress for `limit` fails (see {@link ScanTiming}).
 * Expected: the entries, the imports of a parsed module, and the imports of a waiting module
 * (found before it is parsed). External imports are never expected.
 */
import { GwenError } from "@gwenjs/schema";
import { ViteErrorCodes } from "../errors.generated.js";
import { devHint } from "../pipeline/dev-hint.js";
import type { DefinerFiles } from "./definer.js";
import { fileAlone, type PlaceOf } from "./flags.js";
import type { LinkedModule } from "./asks.js";
import { liveUses, type ModuleText } from "./live.js";
import { ImportsCache } from "./module-imports.js";
import type { FeatureUse } from "./names.js";
import { isAuthored } from "./package-of.js";
import type { Asked } from "./reach.js";
import type { Why } from "./tie.js";

type Resolve = (uses: readonly FeatureUse[]) => Map<string, boolean>;

/** What `set` gives back: only `clear` reads it. */
export type ScanHandle = object;

/** The time the scan reads. A test gives its own, so no unit test sleeps. */
export interface ScanClock {
  now(): number;
  set(fn: () => void, ms: number): ScanHandle;
  clear(handle: ScanHandle): void;
}

/**
 * The idle limit of a scan. Idle time runs from the last progress: a module parsed, recorded or
 * marked external (or from the start of the build). It fails when it reaches `limit`.
 */
export interface ScanTiming {
  /** Milliseconds of idle time that fail the scan. */
  readonly limit: number;
  readonly clock: ScanClock;
}

/** The longest idle time of a scan, in milliseconds. */
export const SCAN_IDLE_LIMIT_MS = 30_000;

const timers = new WeakMap<ScanHandle, ReturnType<typeof setTimeout>>();

/** The real time: `process.hrtime` and `setTimeout`. */
export const realClock: ScanClock = {
  now: () => Number(process.hrtime.bigint() / 1_000_000n),
  set(fn, ms) {
    const handle: ScanHandle = {};
    timers.set(handle, setTimeout(fn, ms));
    return handle;
  },
  clear(handle) {
    const timer = timers.get(handle);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(handle);
  },
};

export class FeatureGraph {
  /** Feature name to its value, once the scan is over. Empty before, and after a failed build. */
  values: ReadonlyMap<string, boolean> = new Map();
  /** The file of each definer's `from`, as the modules of the build resolve it. */
  readonly definers: DefinerFiles = new Map();
  /** The imports of the module texts parsed in this build. */
  readonly imports = new ImportsCache();
  private readonly uses = new Map<string, readonly FeatureUse[]>();
  private readonly links = new Map<string, LinkedModule>();
  /** The modules of this build to link once they are parsed: a resolver can wait for that. */
  private readonly texts = new Map<string, ModuleText>();
  /** The links being resolved: the scan is not over without them. */
  readonly linking = new Set<Promise<void>>();
  /** The imports the bundler has for each parsed module. */
  private readonly edges = new Map<string, readonly string[]>();
  /** The entries: nothing of them is left out. */
  private readonly whole = new Set<string>();
  /** The uses the game reaches, once the scan is over. */
  reached: ReadonlyMap<FeatureUse, Asked | undefined> = new Map();
  /** Of the reached uses the function of a definer holds, why each one counts. */
  private readonly why = new Map<FeatureUse, Why>();
  /** The uses read when the values were given. */
  private read: ReadonlySet<FeatureUse> = new Set();
  private readonly expected = new Set<string>();
  /** Modules that were parsed, or wait in `transform`. */
  private readonly ready = new Set<string>();
  private readonly outside = new Set<string>();
  private readonly waiting = new Set<string>();
  private wake: (() => void)[] = [];
  private aborted = false;
  private over = false;
  private settled = false;
  /** Set when the idle limit failed the scan: every waiting module throws it. */
  private failure: GwenError | undefined;
  private lastProgress = 0;
  private timer: ScanHandle | undefined;
  /** Counts the builds: a timer of an earlier build does nothing. */
  private epoch = 0;

  constructor(
    private readonly timing: ScanTiming = { limit: SCAN_IDLE_LIMIT_MS, clock: realClock },
  ) {}

  /** A new build. `keep` (watch mode) keeps the uses of the last one: a cached module is not read again. */
  start(keep: boolean): void {
    if (!keep) for (const kept of [this.uses, this.links, this.edges, this.whole]) kept.clear();
    if (!keep) this.definers.clear();
    this.reached = new Map();
    this.linking.clear();
    this.imports.clear();
    this.expected.clear();
    this.ready.clear();
    this.outside.clear();
    this.waiting.clear();
    this.wake = [];
    this.aborted = false;
    this.over = false;
    this.settled = false;
    this.failure = undefined;
    this.values = new Map();
    this.disarm();
    this.epoch += 1;
    this.lastProgress = this.timing.clock.now();
  }

  /** The build failed: the modules that wait are let go, with no value. */
  abort(): void {
    this.aborted = true;
    this.imports.clear();
    this.release();
  }

  /** The number of the build under way, for work that can end after it. */
  get build(): number {
    return this.epoch;
  }

  /** The scan waits for `id`: it is expected, and neither parsed nor waiting. */
  awaits(id: string): boolean {
    return this.expected.has(id) && !this.ready.has(id);
  }

  /** `id` failed in the build `build`: its scan stops, if it is under way and still waits for it. */
  fail(id: string, build: number): void {
    if (build === this.epoch && this.awaits(id)) this.abort();
  }

  /** `id` will be parsed: an entry, known at `buildStart`. */
  expect(id: string): void {
    this.whole.add(id);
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

  /** `id` was parsed and imports `imports` (resolved ids). `link` links the text `record` kept. */
  parsed(
    id: string,
    imports: readonly string[],
    entry = false,
    link?: (text: ModuleText) => Promise<LinkedModule>,
  ): string[] {
    this.ready.add(id);
    this.edges.set(id, imports);
    if (entry) this.whole.add(id);
    const text = this.texts.get(id);
    // Before `check`, which can end the scan.
    if (text !== undefined && link !== undefined) this.await(id, link(text));
    this.progress();
    const fresh = this.discovered(imports);
    this.check();
    return fresh;
  }

  /** `id` is not in the bundle (an external import): it will never be parsed. */
  external(id: string): void {
    this.progress();
    this.outside.add(id);
    if (this.expected.delete(id)) this.check();
  }

  /** Keeps the uses of one module, with its links or the text to link once it is parsed. */
  record(id: string, uses: readonly FeatureUse[], link?: LinkedModule, text?: ModuleText): void {
    this.progress();
    if (uses.length === 0) this.uses.delete(id);
    else this.uses.set(id, uses);
    if (link === undefined) this.links.delete(id);
    else this.links.set(id, link);
    if (text === undefined) this.texts.delete(id);
    else this.texts.set(id, text);
    // The ones of the last build: `parsed` gives the new ones.
    this.edges.delete(id);
  }

  /** The scan is not over before the links of `id` are known. */
  private await(id: string, found: Promise<LinkedModule>): void {
    const epoch = this.epoch;
    const done: Promise<void> = found.then((module) => {
      if (epoch !== this.epoch) return;
      this.links.set(id, module);
      this.linking.delete(done);
      this.progress();
      this.check();
    });
    this.linking.add(done);
  }

  /**
   * Reads again which uses the game reaches, at the end. Throws `VITE:FEATURE_OFF` for one of a
   * left out feature: a late module. A doubt counts if the scan read it and `fixed` lacks it.
   * `place` writes where that use is, once it is refused.
   */
  refuse(fixed: ReadonlyMap<string, unknown>, place: PlaceOf = fileAlone): void {
    this.live();
    for (const use of this.reached.keys()) {
      const counts = !use.doubt || (this.read.has(use) && !fixed.has(use.feature));
      if (counts && this.values.get(use.feature) === false) throw this.leftOut(use, place);
    }
  }

  /**
   * Waits for the end of the scan, then gives the value of every feature.
   * `undefined` when the build failed meanwhile: its error is already reported. Throws the idle
   * limit error, also for a module that begins to wait after it.
   */
  async settle(id: string, resolve: Resolve): Promise<ReadonlyMap<string, boolean> | undefined> {
    if (!this.over && !this.aborted) {
      this.ready.add(id);
      this.waiting.add(id);
      const released = new Promise<void>((done) => this.wake.push(done));
      this.check();
      this.arm();
      await released;
    }
    if (this.failure !== undefined) throw this.failure;
    if (this.aborted) return undefined;
    this.finish(resolve);
    return this.values;
  }

  /** Computes the values from the uses the game reaches, once. */
  finish(resolve: Resolve): void {
    this.disarm();
    if (this.settled) return;
    this.live();
    this.read = new Set([...this.uses.values()].flat());
    try {
      this.values = resolve([...this.reached.keys()]);
    } catch (error) {
      // Every module that waits throws this one error, not one each.
      if (error instanceof GwenError) this.failure = error;
      throw error;
    }
    this.settled = true;
  }

  private live(): void {
    this.why.clear();
    this.reached = liveUses(this.uses, this.links, this.edges, this.whole, this.definers, this.why);
  }

  /** The modules whose names were walked for a definer. */
  walked(): string[] {
    return [...this.links].flatMap(([id, { exports }]) => (exports?.walked ? [id] : []));
  }

  /** For each `defineScene` call of a definer's function: its first doubt `on` takes, and why. */
  heldCalls(on: (use: FeatureUse) => boolean) {
    const calls = new Map<string, Why & { readonly use: FeatureUse }>();
    for (const use of this.unproven()) {
      const why = this.why.get(use);
      if (why === undefined || !on(use)) continue;
      const call = `${use.file}\n${use.held?.binding}\n${use.held?.nth}`;
      if (!calls.has(call)) calls.set(call, { ...why, use });
    }
    return [...calls.values()];
  }

  /**
   * For each feature every reached use of which is a doubt: its first one, and not a silent one
   * when another is there.
   */
  doubts(): FeatureUse[] {
    const first = new Map<string, FeatureUse>();
    for (const use of this.unproven()) {
      const kept = first.get(use.feature);
      if (kept === undefined || (kept.silent === true && use.silent !== true)) {
        first.set(use.feature, use);
      }
    }
    return [...first.values()];
  }

  /** The silent doubts, one for each feature and file: `engine.debug` lists them under `false`. */
  silenced(): FeatureUse[] {
    const first = new Map<string, FeatureUse>();
    for (const use of this.unproven()) {
      const key = `${use.feature}\n${use.file}`;
      if (use.silent === true && !first.has(key)) first.set(key, use);
    }
    return [...first.values()];
  }

  /**
   * The doubts the notes speak of. One for each feature, in a file of the author and on code the
   * scan could not read there. `every` (`engine.debug`): one for each feature and file, of any
   * file, on code the scan could not read when the file has one.
   */
  noted(every: boolean): FeatureUse[] {
    const picked = new Map<string, FeatureUse>();
    for (const use of this.unproven()) {
      if (!every && (use.quiet === true || !isAuthored(use.file))) continue;
      const key = every ? `${use.feature}\n${use.file}` : use.feature;
      const kept = picked.get(key);
      if (kept === undefined || (kept.quiet === true && use.quiet !== true)) picked.set(key, use);
    }
    return [...picked.values()];
  }

  /** The reached uses of the features with no sure one. */
  private unproven(): FeatureUse[] {
    const uses = [...this.reached.keys()];
    const sure = new Set(uses.filter((use) => !use.doubt).map((use) => use.feature));
    return uses.filter((use) => !sure.has(use.feature));
  }

  private check(): void {
    if (this.over || this.expected.size === 0 || this.linking.size > 0) return;
    for (const id of this.expected) if (!this.ready.has(id)) return;
    this.over = true;
    this.release();
  }

  private progress(): void {
    this.lastProgress = this.timing.clock.now();
  }

  /** One timer at a time, while a module waits. It fires when the idle time can reach the limit. */
  private arm(): void {
    if (this.over || this.aborted || this.timer !== undefined) return;
    const { limit, clock } = this.timing;
    const idle = clock.now() - this.lastProgress;
    const epoch = this.epoch;
    this.timer = clock.set(() => this.fire(epoch), Math.max(0, limit - idle));
  }

  private disarm(): void {
    if (this.timer === undefined) return;
    this.timing.clock.clear(this.timer);
    this.timer = undefined;
  }

  private fire(epoch: number): void {
    if (epoch !== this.epoch) return;
    this.timer = undefined;
    if (this.over || this.aborted) return;
    const { limit, clock } = this.timing;
    if (clock.now() - this.lastProgress >= limit) {
      this.failure = this.timeout();
      this.abort();
    } else this.arm();
  }

  private leftOut(use: FeatureUse, place: PlaceOf): GwenError {
    return new GwenError(
      ViteErrorCodes.FEATURE_OFF,
      `${place(use)} uses ${use.what}, but the "${use.feature}" feature was left out: ` +
        `the scan was over when this module was read.`,
      {
        composable: "gwen",
        hint: devHint(
          `Set features.${use.feature} to true in gwen.config.ts, or import this module from the entry.`,
        ),
      },
    );
  }

  private timeout(): GwenError {
    const pending = [...this.expected].filter((id) => !this.ready.has(id));
    return new GwenError(
      ViteErrorCodes.FEATURE_SCAN_TIMEOUT,
      `The scan of the build made no progress for ${this.timing.limit} ms. ` +
        `pending: ${pending.join(", ")}. waiting: ${[...this.waiting].join(", ")}.`,
      {
        composable: "gwen",
        hint: devHint(
          "Do not wait for a module that reads a feature flag from a hook of a module that is not parsed yet.",
        ),
      },
    );
  }

  private release(): void {
    this.disarm();
    for (const done of this.wake) done();
    this.wake = [];
  }
}
