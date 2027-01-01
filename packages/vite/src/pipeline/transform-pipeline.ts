/**
 * One AST pass per module. Units share that program and never re-parse.
 * Callees resolve through the import binding, the scope index and auto-imports.
 * `autoImports` is read when a module is transformed.
 * Project barrels are followed before units run. The cache lives on this plugin.
 */

import type { Program } from "oxc-parser";
import type { Alias, Plugin } from "vite";
import type { AutoImport } from "@gwenjs/kit";
import { GwenError, type GwenSourceTransform as KitSourceTransform } from "@gwenjs/schema";
import { ViteErrorCodes } from "../errors.generated.js";
import { CONSTANT_CALLS_UNIT } from "../transforms/constant-calls.js";
import { applyEdits } from "./apply-edits.js";
import {
  collectTerminalSources,
  followBarrels,
  type BarrelDeps,
  type Barrels,
  type NamedUnit,
} from "./barrel.js";
import { devHint } from "./dev-hint.js";
import { buildImportTable } from "./import-table.js";
import {
  createKitContext,
  indexAstNodes,
  programNode,
  rethrowKitFailure,
  rethrowUnitFailure,
  toInternalEdit,
} from "./kit-transform.js";
import { createOptOut } from "./opt-out.js";
import { importedPrefabs } from "../transforms/imported-prefab.js";
import { isScriptModule, lineColumn, parseModule } from "./parse.js";
import { createModuleResolver, type ModuleResolver } from "./resolve-callee.js";
import type {
  DefinerList,
  GwenImportBinding,
  GwenSourceTransform,
  TransformContext,
  TransformEdit,
} from "./types.js";

/** In-plugin handle. `register` and `registerKit` are refused after `buildStart`. */
export interface GwenTransformPipelineApi {
  register(t: GwenSourceTransform): void;
  registerKit(t: KitSourceTransform): void;
  readonly names: readonly string[];
}

interface SourceLoc {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

function isSourceLoc(value: unknown): value is SourceLoc {
  if (typeof value !== "object" || value === null) return false;
  if (!("file" in value) || !("line" in value) || !("column" in value)) return false;
  return (
    typeof value.file === "string" &&
    typeof value.line === "number" &&
    typeof value.column === "number"
  );
}

function readOwnLoc(err: GwenError): SourceLoc | undefined {
  if (!Object.hasOwn(err, "loc") || !("loc" in err)) return undefined;
  const loc: unknown = err.loc;
  if (!isSourceLoc(loc)) return undefined;
  return loc;
}

/** The units a load of `gwen.config.ts` registers: `rearm` drops them for the next load. */
const CONFIG_UNITS: ReadonlySet<string> = new Set(["gwen:variant-guard", CONSTANT_CALLS_UNIT]);

/** One recorded warning, in the shape of the kit host log. */
interface PendingWarning {
  readonly message: string;
  readonly code: string;
  readonly id: string;
  readonly loc: SourceLoc;
  readonly once: string | undefined;
}

function acceptsModule(id: string): boolean {
  if (id.startsWith("\0")) return false;
  if (id.includes("/node_modules/")) return false;
  return isScriptModule(id);
}

function tagEdit(edit: TransformEdit, unit: string): TransformEdit & { unit: string } {
  if (edit.kind === "insert") return { kind: "insert", at: edit.at, text: edit.text, unit };
  if (edit.kind === "overwrite") {
    return { kind: "overwrite", start: edit.start, end: edit.end, text: edit.text, unit };
  }
  return { kind: "remove", start: edit.start, end: edit.end, unit };
}

export function createContext(
  id: string,
  code: string,
  comments: TransformContext["comments"],
  resolver: ModuleResolver,
  emitFile: TransformContext["emitFile"],
  program: Program,
  pending: PendingWarning[],
  debugLines: string[] | undefined,
  root: string,
  prefabs: ReadonlySet<string>,
): TransformContext {
  const isOptedOut = createOptOut(code, comments, program);
  const warned = new Set<string>();
  const context: TransformContext = {
    id,
    code,
    comments,
    root,
    importedPrefabs: prefabs,
    resolveCallee: resolver.resolveCallee,
    definerOf: resolver.definerOf,
    calls: resolver.calls,
    resolveImport: resolver.resolveImport,
    isModuleScopeBinding: resolver.isModuleScopeBinding,
    resolveConstString: resolver.resolveConstString,
    bindingOf: resolver.bindingOf,
    isOptedOut,
    debug(node, what): void {
      if (debugLines === undefined) return;
      const file = id.startsWith(`${root}/`) ? id.slice(root.length + 1) : id;
      debugLines.push(
        `[gwen:hot-path] skip ${file}:${lineColumn(code, node.start).line} — ${what}`,
      );
    },
    warn(errorCode, node, what, options): void {
      const key = `${errorCode}:${node.start}`;
      if (warned.has(key)) return;
      warned.add(key);
      const place = lineColumn(code, node.start);
      const hint = options?.hint === undefined ? undefined : devHint(options.hint);
      const composable = options?.composable;
      const error = new GwenError(
        errorCode,
        what,
        composable === undefined ? { hint } : { composable, hint },
      );
      pending.push({
        message: error.message,
        code: errorCode,
        id,
        loc: { file: id, line: place.line, column: place.column - 1 },
        once: options?.once,
      });
    },
    raise(errorCode, node, what, hint, cause): never {
      const place = lineColumn(code, node.start);
      const hintText = hint === undefined ? undefined : devHint(hint);
      const error = new GwenError(errorCode, what, {
        composable: "gwen",
        hint: hintText,
        cause,
      });
      // Vite's `generateCodeFrame` and `originalPositionFor` take a 0-based column.
      throw Object.assign(error, {
        loc: { file: id, line: place.line, column: place.column - 1 },
      });
    },
  };
  if (emitFile === undefined) return context;
  return { ...context, emitFile };
}

/** Plugin plus what `gwen()` does in process. Neither is part of {@link GwenTransformPipelineApi}. */
type ArmedPipeline = Plugin & {
  api: GwenTransformPipelineApi;
  rearm(): void;
  /** A line in the log of the config that runs. */
  info(line: string): void;
  /** Takes a load's skip log at once, and its units and definers from the next `buildStart`. */
  reconfigure(load: { units: readonly GwenSourceTransform[]; debug: boolean } & DefinerList): void;
};

export function createTransformPipeline(options: {
  units: GwenSourceTransform[];
  autoImports?: readonly AutoImport[];
  definers?: DefinerList["definers"];
  debug?: boolean;
}): ArmedPipeline {
  const autoImports = options.autoImports ?? [];
  const builtIns = [...options.units];
  let logSkips = options.debug === true;
  let definers = options.definers ?? [];
  let frozenDefiners = definers;
  const kitUnits: KitSourceTransform[] = [];
  const registered: GwenSourceTransform[] = [];
  let ordered: readonly NamedUnit[] = builtIns;
  let frozenBuiltIns: readonly GwenSourceTransform[] = builtIns;
  let frozenKit: readonly KitSourceTransform[] = [];
  let frozenRegistered: readonly GwenSourceTransform[] = [];
  let frozen = false;
  // Open while a reload may register. Transform keeps the frozen snapshots until buildStart.
  let rearmed = false;
  let projectRoot = "";
  let projectAliases: readonly Alias[] = [];
  let command = "serve";
  let logger: { info(message: string): void } | undefined;
  // Takes the four above from the last resolved config: in `gwen()`, `buildStart` waits for the swap.
  let takeConfig = (): void => {};
  const barrelCache = new Map<string, Barrels>();
  /** Per module, the `once` counts of its last successful transform on this pipeline. */
  const told = new Map<string, ReadonlyMap<string, number>>();
  /** The modules the constant calls refused, until they pass. */
  const refused = new Set<string>();

  function liveNames(): readonly NamedUnit[] {
    return [...builtIns, ...kitUnits, ...registered];
  }

  function currentNames(): readonly NamedUnit[] {
    if (frozen) return ordered;
    return liveNames();
  }

  function findNamed(name: string): { readonly name: string } | undefined {
    for (const unit of builtIns) {
      if (unit.name === name) return unit;
    }
    for (const unit of kitUnits) {
      if (unit.name === name) return unit;
    }
    for (const unit of registered) {
      if (unit.name === name) return unit;
    }
    return undefined;
  }

  function refuseFrozen(): void {
    // The re-arm window accepts register() while transform still reads the frozen snapshots.
    if (!frozen || rearmed) return;
    throw new GwenError(
      ViteErrorCodes.TRANSFORM_UNSUPPORTED,
      "register() was called after buildStart.",
      { composable: "gwen" },
    );
  }

  function refuseDuplicate(
    name: string,
    seen: { readonly name: string } | undefined,
    unit: object,
  ): void {
    if (seen === undefined) return;
    if (seen === unit) return;
    throw new GwenError(
      ViteErrorCodes.TRANSFORM_UNSUPPORTED,
      `register() was called with a different unit named ${name}.`,
      { composable: "gwen" },
    );
  }

  /**
   * Clears the live kit units, puts the live registrations back to those of the last
   * `buildStart` minus the units of the config (the variant guard and the constant calls), and
   * clears the barrel cache. What a refused load,
   * or the server it left running, registered since is dropped. Before the first `buildStart`
   * every other registration stays. Opens the re-arm window so `register` and `registerKit`
   * are accepted. Does not unfreeze: `transform` keeps `frozenKit`, `frozenRegistered`
   * and `ordered` until the next `buildStart`, which closes the window and re-snapshots.
   */
  function rearm(): void {
    kitUnits.length = 0;
    const running = frozen ? frozenRegistered : registered;
    const kept = running.filter((unit) => !CONFIG_UNITS.has(unit.name));
    registered.length = 0;
    registered.push(...kept);
    barrelCache.clear();
    rearmed = true;
  }

  function reconfigure(load: Parameters<ArmedPipeline["reconfigure"]>[0]): void {
    builtIns.splice(0, builtIns.length, ...load.units);
    definers = load.definers ?? [];
    logSkips = load.debug;
  }

  const api: GwenTransformPipelineApi = {
    register(unit): void {
      refuseFrozen();
      const seen = findNamed(unit.name);
      refuseDuplicate(unit.name, seen, unit);
      if (seen === unit) return;
      registered.push(unit);
    },
    registerKit(transform): void {
      refuseFrozen();
      const seen = findNamed(transform.name);
      refuseDuplicate(transform.name, seen, transform);
      if (seen === transform) return;
      kitUnits.push(transform);
    },
    get names(): readonly string[] {
      return currentNames().map((unit) => unit.name);
    },
  };

  const plugin: ArmedPipeline = {
    name: "gwen:transform-pipeline",
    enforce: "pre",
    configResolved(config) {
      takeConfig = () => {
        projectRoot = config.root;
        projectAliases = config.resolve.alias;
        command = config.command;
        logger = config.logger;
      };
      // Nothing is frozen, so no server runs on an earlier config.
      if (!frozen) takeConfig();
    },
    buildStart() {
      takeConfig();
      frozenBuiltIns = [...builtIns];
      frozenKit = [...kitUnits];
      frozenRegistered = [...registered];
      frozenDefiners = definers;
      ordered = [...frozenBuiltIns, ...frozenKit, ...frozenRegistered];
      frozen = true;
      rearmed = false;
    },
    async transform(code, id) {
      if (!acceptsModule(id)) return null;
      try {
        const parsed = parseModule(id, code);
        const units = currentNames();
        const activeDefiners = frozen ? frozenDefiners : definers;
        // A star re-export of a package binds the names its definers declare.
        const declared = activeDefiners.map(({ call, from }) => ({
          name: "gwen:definers",
          terminalSources: { [from]: [call] },
        }));
        const deps: BarrelDeps = {
          importer: id,
          root: projectRoot,
          aliases: projectAliases,
          cache: barrelCache,
          terminalSources: collectTerminalSources([...units, ...declared]),
          resolve: (specifier, importer) => this.resolve(specifier, importer),
        };
        const followed =
          units.length === 0
            ? new Map<string, GwenImportBinding>()
            : await followBarrels(buildImportTable(parsed.program), deps);
        const emitFile =
          command === "build"
            ? (asset: { type: "asset"; fileName: string; source: Uint8Array }): string =>
                this.emitFile({ type: "asset", fileName: asset.fileName, source: asset.source })
            : undefined;
        const activeBuiltIns = frozen ? frozenBuiltIns : builtIns;
        const activeKit = frozen ? frozenKit : kitUnits;
        const activeRegistered = frozen ? frozenRegistered : registered;
        const known = { autoImports, definers: activeDefiners };
        const resolver = createModuleResolver({
          program: parsed.program,
          code,
          followed,
          ...known,
        });
        const prefabs = await importedPrefabs(parsed.program, resolver, { ...deps, ...known });
        const pending: PendingWarning[] = [];
        const debugLines: string[] | undefined = logSkips ? [] : undefined;
        const context = createContext(
          id,
          code,
          parsed.comments,
          resolver,
          emitFile,
          parsed.program,
          pending,
          debugLines,
          projectRoot,
          prefabs,
        );
        const tagged: Array<TransformEdit & { unit: string }> = [];
        for (const unit of activeBuiltIns) {
          let produced: readonly TransformEdit[];
          try {
            produced = await unit.run(parsed.program, context);
          } catch (caught) {
            rethrowUnitFailure(unit.name, id, caught);
          }
          for (const edit of produced) tagged.push(tagEdit(edit, unit.name));
        }
        if (activeKit.length > 0) {
          const ast = programNode(parsed.program);
          let nodes: ReturnType<typeof indexAstNodes> | undefined;
          const nodeIndex = (): ReturnType<typeof indexAstNodes> => {
            const cached = nodes;
            if (cached !== undefined) return cached;
            const built = indexAstNodes(parsed.program);
            nodes = built;
            return built;
          };
          for (const kit of activeKit) {
            const sourceText = code;
            const publicContext = createKitContext({
              id,
              code: sourceText,
              program: parsed.program,
              resolver,
              nodes: nodeIndex,
              unitName: kit.name,
              emitFile,
              warn: (log) => {
                this.warn(log);
              },
            });
            let produced: readonly ReturnType<typeof toInternalEdit>[];
            try {
              const edits = await kit.run(ast, publicContext);
              const copied: ReturnType<typeof toInternalEdit>[] = [];
              for (const edit of edits) copied.push(toInternalEdit(edit, sourceText.length));
              produced = copied;
            } catch (caught) {
              rethrowKitFailure(kit.name, id, caught);
            }
            for (const edit of produced) tagged.push(tagEdit(edit, kit.name));
          }
        }
        for (const unit of activeRegistered) {
          let produced: readonly TransformEdit[];
          try {
            produced = await unit.run(parsed.program, context);
          } catch (caught) {
            if (unit.name === CONSTANT_CALLS_UNIT) refused.add(id);
            rethrowUnitFailure(unit.name, id, caught);
          }
          for (const edit of produced) tagged.push(tagEdit(edit, unit.name));
        }
        refused.delete(id);
        const counts = new Map<string, number>();
        for (const { once, ...log } of pending) {
          const count = once === undefined ? 0 : (counts.get(once) ?? 0) + 1;
          if (once !== undefined) counts.set(once, count);
          if (once === undefined || count > (told.get(id)?.get(once) ?? 0)) this.warn(log);
        }
        for (const line of debugLines ?? []) logger?.info(line);
        const applied = applyEdits(id, code, tagged);
        // Only now: a transform that failed records nothing.
        told.set(id, counts);
        if (applied === null) return null;
        return {
          code: applied.code,
          map: applied.s.generateMap({ hires: true, source: id, includeContent: true }),
        };
      } catch (caught) {
        if (!(caught instanceof GwenError)) throw caught;
        const loc = readOwnLoc(caught);
        if (loc === undefined) this.error({ message: caught.message, id, cause: caught });
        this.error({ message: caught.message, id, loc, cause: caught });
      }
    },
    watchChange(id): void {
      if (!barrelCache.has(id)) return;
      barrelCache.clear();
    },
    // Vite stops at a module it never analyzed, so a file refused at its first load would stay on
    // the page. Its importers are analyzed: Vite walks up from them and decides what to send.
    hotUpdate({ modules }) {
      const stuck = modules.filter(
        ({ id, isSelfAccepting }) => isSelfAccepting === undefined && refused.has(id ?? ""),
      );
      return [...modules, ...stuck.flatMap(({ importers }) => [...importers])];
    },
    rearm,
    reconfigure,
    info: (line) => logger?.info(line),
    api,
  };

  return plugin;
}
