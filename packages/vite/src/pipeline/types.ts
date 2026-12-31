/**
 * Internal types for the one-pass source transform pipeline.
 * The five structural types are the public contract from `@gwenjs/schema`.
 * Only oxc `Program`, `CallExpression`, `Comment` and `Node` are imported here.
 */

import type { CallExpression, Comment, Node, Program } from "oxc-parser";
import type { ScopeTrackerNode } from "oxc-walker";
import type {
  GwenAstArgument,
  GwenAstNode,
  GwenCallSite,
  GwenImportBinding,
  GwenSourceRange,
} from "@gwenjs/schema";
import { ViteErrorCodes } from "../errors.generated.js";

export type { GwenAstArgument, GwenAstNode, GwenCallSite, GwenImportBinding, GwenSourceRange };

/** One value of {@link ViteErrorCodes}. */
export type ViteErrorCode = (typeof ViteErrorCodes)[keyof typeof ViteErrorCodes];

/**
 * Framework callees the pipeline can resolve.
 * Ticket #66 list, plus `onPreload`, `onTransitionExit`, and `defineComponent`.
 * The frame callbacks and `useService` / `useWasmModule` feed `gwen:hot-path-warn`.
 * `onTransitionEnter` is not in this union.
 */
export type GwenCallee =
  | "defineSystem"
  | "onUpdate"
  | "useQuery"
  | "useComponent"
  | "defineScene"
  | "onEnter"
  | "onExit"
  | "onPreload"
  | "onTransitionExit"
  | "defineActor"
  | "definePrefab"
  | "useActor"
  | "defineLayout"
  | "defineZone"
  | "defineComponent"
  | "withAsyncContext"
  | "defineHooks"
  | "useTween"
  | "onBeforeUpdate"
  | "onAfterUpdate"
  | "onRender"
  | "useService"
  | "useWasmModule";

/** The GWEN function a call of a definer stands for. */
export const DEFINER_CALLEES = {
  scene: "defineScene",
  actor: "defineActor",
  system: "defineSystem",
  prefab: "definePrefab",
  query: "useQuery",
  component: "defineComponent",
  layout: "defineLayout",
  zone: "defineZone",
} as const satisfies Record<string, GwenCallee>;

/** A package's function that makes what one of GWEN makes. `from` is compared letter for letter. */
export type GwenDefiner = {
  readonly call: string;
  readonly from: string;
  readonly takesName?: true;
} & (
  | {
      readonly makes: "scene";
      /** The position, from 0, of the argument that holds the options of the scene. */
      readonly optionsAt?: number;
    }
  | {
      readonly makes: Exclude<keyof typeof DEFINER_CALLEES, "scene">;
      readonly optionsAt?: never;
    }
);

/** The definers a pipeline or a scanner reads. None by default. */
export interface DefinerList {
  readonly definers?: readonly GwenDefiner[];
}

/** One edit against the original source. Offsets are in that original text. */
export type TransformEdit =
  | { kind: "insert"; at: number; text: string }
  | { kind: "overwrite"; start: number; end: number; text: string }
  | { kind: "remove"; start: number; end: number };

/**
 * Per-module context shared by every unit.
 * `hint` is `string | undefined` so a prod ternary typechecks
 * (`packages/schema/src/errors.ts:22-28`).
 */
export interface TransformContext {
  readonly id: string;
  readonly code: string;
  readonly comments: readonly Comment[];
  readonly root: string;
  /** Local names of the imports that hold a prefab, among those a `defineActor` call starts with. */
  readonly importedPrefabs: ReadonlySet<string>;
  resolveCallee(node: CallExpression): GwenCallee | null;
  /** The definer called, or `null`: its arguments are the package's, not those of GWEN. */
  definerOf(node: CallExpression): GwenDefiner | null;
  calls(): readonly GwenCallSite[];
  resolveImport(node: Node): GwenImportBinding | null;
  isModuleScopeBinding(name: string, at: number): boolean;
  /**
   * The string a `const` binding holds, when the identifier refers to `const name = "<text>"`
   * visible at the call (the same or an enclosing scope of the same module).
   * `undefined` when that name is also declared anywhere in the module with `var` (any position,
   * including a destructuring pattern), `enum`, `namespace`, or `import name = …`.
   * `undefined` for every other binding (`let`, a parameter, an import, a destructured name),
   * for an init that is not a string literal (a template, another identifier), and for a name no
   * scope declares. A shadowing binding the scope index sees wins.
   * A use in the temporal dead zone of the const is followed too: that module throws a ReferenceError at runtime anyway.
   */
  resolveConstString(node: { readonly name: string; readonly start: number }): string | undefined;
  /** The declaration of an identifier. `null` when none is known for sure. */
  bindingOf(node: { readonly name: string; readonly start: number }): ScopeTrackerNode | null;
  emitFile?(asset: { type: "asset"; fileName: string; source: Uint8Array }): string;
  raise(
    code: ViteErrorCode,
    node: { start: number; end: number },
    what: string,
    hint?: string | undefined,
    cause?: unknown,
  ): never;
  /**
   * True when a directive precedes the first statement, or when a directive is the leading
   * comment of a node that starts at `node.start`. Ancestors are not consulted: a unit checks
   * each enclosing node it cares about.
   */
  isOptedOut(node: { start: number }): boolean;
  /**
   * With `optimizer.debug`, queues one skip line for the module path, the line of `node` and
   * `what`; a no-op otherwise. Logged after every unit ran; a unit failure drops it, like `warn`.
   */
  debug(node: { start: number }, what: string): void;
  /**
   * Records a build warning. It is deduped by code and position, then logged once
   * after every unit ran. A unit failure drops the warnings of that module.
   * With `once`, a warning is logged only when the last successful transform of the module on
   * this pipeline had fewer warnings with the same `once` text.
   */
  warn(
    code: ViteErrorCode,
    node: { start: number; end: number },
    what: string,
    options?: {
      readonly composable?: string;
      readonly hint?: string | undefined;
      readonly once?: string;
    },
  ): void;
}

/** One pure unit. `name` is `gwen:` plus a short id. */
export interface GwenSourceTransform {
  readonly name: `gwen:${string}`;
  run(
    program: Program,
    ctx: TransformContext,
  ): readonly TransformEdit[] | Promise<readonly TransformEdit[]>;
}
