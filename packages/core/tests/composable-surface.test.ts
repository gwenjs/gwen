/**
 * @file Target composable surface of the five core entries (#75, P-75-2).
 *
 * Every table below describes the surface after the rename and move, not the
 * surface of today. A name that is on the wrong entry, or not yet renamed,
 * fails here.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { AutoImport, GwenKit } from "@gwenjs/schema";
import * as kit from "@gwenjs/kit";
import * as root from "../src/index";
import * as system from "../src/system/index";
import * as actor from "../src/actor/index";
import * as scene from "../src/scene-entry";
import * as tween from "../src/tween/index";
import actorModule from "../src/actor/module.js";
import systemModule from "../src/system/module.js";
import sceneModule from "../src/scene/module.js";
import tweenModule from "../src/tween/module.js";

const ENTRIES: Record<string, object> = { root, system, actor, scene, tween };
const ENTRY_NAMES = ["root", "system", "actor", "scene", "tween"] as const;
type EntryName = (typeof ENTRY_NAMES)[number];

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PREFIX_RULE = /^(define|use|on|place|create|get|with|set|bind|clear|is|try)[A-Z]/;

const EASING_NAMES = [
  "linear",
  "easeInQuad",
  "easeOutQuad",
  "easeInOutQuad",
  "easeInCubic",
  "easeOutCubic",
  "easeInOutCubic",
  "easeInQuart",
  "easeOutQuart",
  "easeInOutQuart",
  "easeInSine",
  "easeOutSine",
  "easeInOutSine",
  "easeInExpo",
  "easeOutExpo",
  "easeInOutExpo",
  "easeInBack",
  "easeOutBack",
  "easeInOutBack",
  "easeInElastic",
  "easeOutElastic",
  "easeInOutElastic",
  "easeInBounce",
  "easeOutBounce",
  "easeInOutBounce",
  "spring",
];

/** Exports for plugin authors: a game does not call them, so no `module.ts` lists them. */
const PLUGIN_AUTHOR_EXPORTS: readonly string[] = ["onFactoryEnd"];

interface Classification {
  /** Function exports that follow the prefix rule. */
  prefixed: readonly string[];
  /** Function exports that do not follow it, each with the reason. */
  allowlist: Readonly<Record<string, string>>;
}

const EASING_ALLOWLIST: Readonly<Record<string, string>> = Object.fromEntries(
  EASING_NAMES.map((name) => [name, "easing function, named after the curve"]),
);

const SURFACE: Record<EntryName, Classification> = {
  root: {
    prefixed: [
      "createEntityId",
      "defineComponent",
      "useHook",
      "onCleanup",
      "withCleanup",
      "defineHooks",
      "createEngine",
      "createErrorBus",
      "createLogger",
      "useEngine",
      "withAsyncContext",
      "createEngineLocal",
      "isEntityDormant",
      "getComponentAfterPendingOps",
      "isAliveAfterPendingOps",
    ],
    allowlist: {
      emit: "fires a user hook; the one verb-named composable on the root",
      setupGwen: "async engine bootstrap, the setup counterpart of createEngine",
      unpackEntityId: "pure helper, inverse of createEntityId",
      consoleLogProvider: "factory of the default log provider, not a composable",
      asFullEngine: "narrows the plugin setup engine; takes that engine and needs no context",
      reportRejectedHook:
        "publishes a rejected callHook on the error bus; takes the engine explicitly",
      watchPause: "takes the scope explicitly and returns a stop function",
    },
  },
  system: {
    prefixed: [
      "defineSystem",
      "onUpdate",
      "onBeforeUpdate",
      "onAfterUpdate",
      "onRender",
      "useQuery",
      "useService",
      "useWasmModule",
      "useComponent",
      "useComponentLookup",
      "useTimer",
    ],
    allowlist: {},
  },
  actor: {
    prefixed: [
      "defineActor",
      "onStart",
      "onDestroy",
      "onRelease",
      "onReset",
      "onEnable",
      "onDisable",
      "onFactoryEnd",
      "useEntityId",
      "tryUseEntityId",
      "useSelf",
      "useStates",
      "definePrefab",
      "useActor",
      "usePrefab",
      "defineLayout",
      "useLayout",
      "useTransform",
      "useTransform3D",
      "useChildren",
      "placeActor",
      "placeGroup",
      "placePrefab",
      "defineActorPool",
      "useActorPool",
      "useActorQuery",
      "useActorLookup",
      "defineTrait",
      "useTrait",
      "useTraitOf",
    ],
    allowlist: {
      watchActorLeaks: "dev-time leak watcher that returns a stop function",
    },
  },
  scene: {
    prefixed: [
      "defineScene",
      "useScenes",
      "useOwnerScene",
      "useSystem",
      "onEnter",
      "onExit",
      "onTransitionExit",
      "onTransitionEnter",
      "onPreload",
    ],
    allowlist: {
      deny: "verdict value of a canEnter guard, read as data by the navigator",
      redirect: "verdict value of a canEnter guard, read as data by the navigator",
    },
  },
  tween: {
    prefixed: ["useTween", "useSequence"],
    allowlist: EASING_ALLOWLIST,
  },
};

// A class is detected by its source text, which starts with `class`.
function isClass(value: unknown): boolean {
  return typeof value === "function" && /^class\b/.test(Function.prototype.toString.call(value));
}

function isFunctionExport(value: unknown): boolean {
  return typeof value === "function" && !isClass(value);
}

function functionExports(entry: object): string[] {
  return Object.entries(entry)
    .filter(([, value]) => isFunctionExport(value))
    .map(([name]) => name)
    .sort();
}

function valueExports(entry: object): string[] {
  return Object.entries(entry)
    .filter(([, value]) => !isClass(value))
    .map(([name]) => name)
    .sort();
}

function difference(left: readonly string[], right: readonly string[]): string[] {
  const rightSet = new Set(right);
  return left.filter((name) => !rightSet.has(name)).sort();
}

// The recording kit follows tests/modules/built-in-modules.test.ts: the module
// contract is public, so the test feeds it a kit that stores the auto-imports.
function isKit(value: object): value is GwenKit {
  return "options" in value;
}

function recordingKit(stored: AutoImport[]): GwenKit {
  const target = { options: {} };
  const proxy = new Proxy(target, {
    get(receiver, key) {
      if (typeof key !== "string") return undefined;
      if (key === "options") return receiver.options;
      if (key === "addAutoImports") {
        return (rows: AutoImport[]) => {
          stored.push(...rows);
        };
      }
      return () => undefined;
    },
  });
  if (!isKit(proxy)) throw new Error("recording kit is missing options");
  return proxy;
}

async function autoImportsOf(
  setup: (gwen: GwenKit) => void | Promise<void>,
): Promise<AutoImport[]> {
  const stored: AutoImport[] = [];
  await setup(recordingKit(stored));
  return stored;
}

describe("composable surface", () => {
  it("prefix rule accepts set, bind, clear, is and try names", () => {
    const accepted = ["setX", "bindX", "clearX", "isX", "tryX", "fetchX", "isx", "add_x"].filter(
      (name) => PREFIX_RULE.test(name),
    );
    expect(accepted).toEqual(["setX", "bindX", "clearX", "isX", "tryX"]);
    // The conformance suite owns the rule every package is checked with: both must agree.
    const source = readFileSync(
      path.join(REPO_ROOT, "packages/plugin-conformance/src/composable-surface.ts"),
      "utf8",
    );
    expect(/export const PREFIX_RULE = \/(.*)\/;/.exec(source)?.[1]).toBe(PREFIX_RULE.source);
  });

  it("every function export matches a prefix rule or the allowlist", () => {
    const report: Record<string, Record<string, string[]>> = {};
    for (const name of ENTRY_NAMES) {
      const table = SURFACE[name];
      const actual = functionExports(ENTRIES[name] ?? {});
      const allowlisted = Object.keys(table.allowlist);
      const classified = [...table.prefixed, ...allowlisted];
      report[name] = {
        unclassified: difference(actual, classified),
        stale: difference(classified, actual),
        notPrefixed: table.prefixed.filter((entry) => !PREFIX_RULE.test(entry)).sort(),
        misfiled: allowlisted.filter((entry) => PREFIX_RULE.test(entry)).sort(),
      };
    }
    const clean = Object.fromEntries(
      ENTRY_NAMES.map((name) => [
        name,
        { unclassified: [], stale: [], notPrefixed: [], misfiled: [] },
      ]),
    );
    expect(report).toEqual(clean);
  });

  it("no value export appears in two entries", () => {
    const owners = new Map<string, string[]>();
    for (const name of ENTRY_NAMES) {
      for (const exported of valueExports(ENTRIES[name] ?? {})) {
        owners.set(exported, [...(owners.get(exported) ?? []), name]);
      }
    }
    const doubled = Object.fromEntries(
      [...owners.entries()]
        .filter(([, entries]) => entries.length > 1)
        .sort(([left], [right]) => left.localeCompare(right)),
    );
    expect(
      doubled,
      `names exported by more than one entry: ${Object.keys(doubled).join(", ")}`,
    ).toEqual({});
  });

  it("root use*/on* exports are exactly useEngine, useHook, onCleanup", () => {
    const rootComposables = Object.keys(root)
      .filter((name) => /^(use|on)[A-Z]/.test(name))
      .sort();
    expect(rootComposables).toEqual(["onCleanup", "useEngine", "useHook"]);
  });

  it("each module.ts auto-import list equals the composable exports of its entry", async () => {
    // Composable export of an entry: a function value export that is not a
    // class, whose name starts in lower case, is not a create*, get* or with*
    // helper, and is not an easing function.
    const composableExports = (entry: object): string[] =>
      functionExports(entry).filter(
        (name) =>
          /^[a-z]/.test(name) &&
          !/^(create|get|with)[A-Z]/.test(name) &&
          !EASING_NAMES.includes(name),
      );

    const modules: Record<string, { specifier: string; entry: object; rows: AutoImport[] }> = {
      actor: {
        specifier: "@gwenjs/core/actor",
        entry: actor,
        rows: await autoImportsOf((gwen) => actorModule.setup({}, gwen)),
      },
      system: {
        specifier: "@gwenjs/core/system",
        entry: system,
        rows: await autoImportsOf((gwen) => systemModule.setup({}, gwen)),
      },
      scene: {
        specifier: "@gwenjs/core/scene",
        entry: scene,
        rows: await autoImportsOf((gwen) => sceneModule.setup({}, gwen)),
      },
      tween: {
        specifier: "@gwenjs/core/tween",
        entry: tween,
        rows: await autoImportsOf((gwen) => tweenModule.setup({ poolSize: 256 }, gwen)),
      },
    };

    const report: Record<string, { missingRow: string[]; extraRow: string[] }> = {};
    const rootRows: string[] = [];
    for (const [name, { specifier, entry, rows }] of Object.entries(modules)) {
      const listed = rows.filter((row) => row.from === specifier).map((row) => row.name);
      const exported = difference(composableExports(entry), PLUGIN_AUTHOR_EXPORTS);
      report[name] = {
        missingRow: difference(exported, listed),
        extraRow: difference(listed, exported),
      };
      rootRows.push(...rows.filter((row) => row.from === "@gwenjs/core").map((row) => row.name));
    }
    expect(report).toEqual({
      actor: { missingRow: [], extraRow: [] },
      system: { missingRow: [], extraRow: [] },
      scene: { missingRow: [], extraRow: [] },
      tween: { missingRow: [], extraRow: [] },
    });

    const allowedRootRows = [
      "useEngine",
      "useHook",
      "emit",
      "onCleanup",
      "defineHooks",
      "defineComponent",
    ];
    const rootExports = valueExports(root);
    expect({
      outsideAllowedRootRows: difference(rootRows, allowedRootRows),
      missingFromRoot: difference(rootRows, rootExports),
    }).toEqual({ outsideAllowedRootRows: [], missingFromRoot: [] });
  });

  it("lookup auto-import", async () => {
    const rows = await autoImportsOf((gwen) => actorModule.setup({}, gwen));
    expect(rows.filter((row) => row.name === "useActorLookup")).toEqual([
      { name: "useActorLookup", from: "@gwenjs/core/actor" },
    ]);
  });

  it("trait auto-import", async () => {
    const names = ["defineTrait", "useTrait", "useTraitOf"];
    const rows = await autoImportsOf((gwen) => actorModule.setup({}, gwen));
    const unlisted = [
      "packages/core/public-api.snap.json",
      "packages/core/README.md",
      "packages/plugin-conformance/src/framework-entries.generated.ts",
    ].flatMap((file) => {
      const text = readFileSync(path.join(REPO_ROOT, file), "utf8");
      return names
        .filter((name) => !new RegExp(`["\`]${name}["\`]`).test(text))
        .map((name) => `${file}: ${name}`);
    });
    expect({ rows: rows.filter((row) => names.includes(row.name)), unlisted }).toEqual({
      rows: names.map((name) => ({ name, from: "@gwenjs/core/actor" })),
      unlisted: [],
    });
  });

  it("onFactoryEnd has no auto-import row", async () => {
    const rows = (await autoImportsOf((gwen) => actorModule.setup({}, gwen))).map(
      (row) => row.name,
    );
    expect({
      exported: functionExports(actor).filter((name) => PLUGIN_AUTHOR_EXPORTS.includes(name)),
      rows: rows.filter((name) => PLUGIN_AUTHOR_EXPORTS.includes(name)),
    }).toEqual({ exported: ["onFactoryEnd"], rows: [] });
  });

  it("onTransitionExit, useSequence exist and the old names do not", () => {
    expect(typeof new Map(Object.entries(scene)).get("onTransitionExit")).toBe("function");
    expect(typeof new Map(Object.entries(tween)).get("useSequence")).toBe("function");
    const leftovers = ENTRY_NAMES.flatMap((name) =>
      ["onTransitionLeave", "defineSequence"]
        .filter((old) => old in (ENTRIES[name] ?? {}))
        .map((old) => `${name}.${old}`),
    );
    expect(leftovers).toEqual([]);
  });

  it("getCurrentScope is exported and useCurrentScope is not", () => {
    expect(typeof new Map(Object.entries(kit)).get("getCurrentScope")).toBe("function");
    expect("useCurrentScope" in kit).toBe(false);
  });

  it("no source file of core, app or vite names useSceneRouter", () => {
    const sourceFiles = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return sourceFiles(full);
        return /\.(ts|tsx|js|mjs)$/.test(entry.name) ? [full] : [];
      });
    const naming = ["core", "app", "vite"]
      .flatMap((pkg) => sourceFiles(path.join(REPO_ROOT, "packages", pkg, "src")))
      .filter((file) => readFileSync(file, "utf8").includes("useSceneRouter"))
      .map((file) => path.relative(REPO_ROOT, file))
      .sort();
    expect(naming).toEqual([]);
  });

  it("the scene entry and its module export neither useSceneRouter nor defineSceneRouter", async () => {
    const rows = (await autoImportsOf((gwen) => sceneModule.setup({}, gwen))).map(
      (row) => row.name,
    );
    expect({
      exported: ["useSceneRouter", "defineSceneRouter"].filter((name) => name in scene),
      rows: rows.filter((name) => name === "useSceneRouter" || name === "defineSceneRouter"),
    }).toEqual({ exported: [], rows: [] });
  });

  it("the README blocks and the generated entries name no useSceneRouter", () => {
    const named = [
      "packages/core/README.md",
      "packages/plugin-conformance/src/framework-entries.generated.ts",
    ].filter((file) => readFileSync(path.join(REPO_ROOT, file), "utf8").includes("useSceneRouter"));
    expect(named).toEqual([]);
  });
});
