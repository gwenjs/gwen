/**
 * `gwen:constant-calls` runs the `check` of each `constantCalls` rule on the constant argument of
 * its calls, in a build and on the dev server. It edits nothing. It is a check, not an
 * optimisation: no optimizer option and no opt-out comment turns it off.
 */

import type { CallExpression } from "oxc-parser";
import { GwenError, type GwenConstantCall } from "@gwenjs/schema";
import { ViteErrorCodes } from "../errors.generated.js";
import { unwrapped } from "../features/scene-options.js";
import { walk } from "../oxc/index.js";
import { collectTerminalSources, type NamedUnit } from "../pipeline/barrel.js";
import { constantValue, type ConstantPath } from "../pipeline/constant-value.js";
import { lineColumn } from "../pipeline/parse.js";
import type { GwenSourceTransform, TransformContext } from "../pipeline/types.js";

export const CONSTANT_CALLS_UNIT = "gwen:constant-calls";

/** An error by its shape: a kit can hold another copy of `@gwenjs/schema`. */
interface KitError {
  readonly code: string;
  readonly message: string;
  readonly docsUrl: string;
  readonly stack?: string | undefined;
}

function isKitError(value: unknown): value is KitError {
  if (typeof value !== "object" || value === null) return false;
  if (!("code" in value) || !("message" in value) || !("docsUrl" in value)) return false;
  return (
    typeof value.code === "string" &&
    typeof value.message === "string" &&
    typeof value.docsUrl === "string"
  );
}

function isThenable(value: unknown): boolean {
  if (typeof value !== "function" && (typeof value !== "object" || value === null)) return false;
  return "then" in value && typeof value.then === "function";
}

/**
 * What `check` threw, at the path given to `raise`, or at the argument without `raise`. A promise
 * that `check` returned is a failure too, whatever it gives.
 */
function failureOf(
  rule: GwenConstantCall,
  value: unknown,
): { readonly error: unknown; readonly path: ConstantPath } | undefined {
  let failure: { readonly error: unknown; readonly path: ConstantPath } | undefined;
  let returned: unknown;
  try {
    returned = rule.check?.(value, {
      raise(path, error) {
        failure = { error, path };
        throw error;
      },
    });
  } catch (error) {
    // `throw undefined` without `raise` is a failure too.
    if (failure === undefined || failure.error !== error) failure = { error, path: [] };
  }
  if (!isThenable(returned)) return failure;
  // The build cannot wait. A refusal of the promise that no one takes would end the process.
  void Promise.resolve(returned).catch(() => {});
  const what = `${rule.name}: \`check\` returned a promise, it must be synchronous.`;
  const error = new GwenError(ViteErrorCodes.TRANSFORM_UNIT_FAILED, what, { composable: "gwen" });
  return { error, path: [] };
}

/** Reads the argument of one call for one rule, and stops the module when `check` refuses it. */
function checkCall(
  rule: GwenConstantCall,
  call: CallExpression,
  ctx: TransformContext,
  unread: (why: string) => void,
): void {
  // A spread at or before the position moves the arguments: the reader refuses the spread.
  const spread = call.arguments
    .slice(0, rule.argument + 1)
    .find((each) => each.type === "SpreadElement");
  const written = spread ?? call.arguments[rule.argument];
  if (written === undefined) return unread("no argument");
  const read = constantValue(written, ctx.bindingOf);
  if (!read.ok) return unread(read.why);
  const failure = failureOf(rule, read.value);
  if (failure === undefined) return;
  const { error } = failure;
  // Without the shape of a GWEN error: the pipeline wraps it, as for any unit.
  if (!isKitError(error)) throw error;
  const place = lineColumn(ctx.code, read.nodeAt(failure.path).start);
  // An error of this copy of the schema: the fields of the one of the kit, its message and stack.
  // The `cause` of an error is not enumerable: the copy of the fields leaves it.
  const cause = "cause" in error ? error.cause : undefined;
  throw Object.assign(new GwenError(error.code, "", { cause }), error, {
    message: error.message,
    stack: error.stack,
    loc: { file: ctx.id, line: place.line, column: place.column - 1 },
  });
}

/**
 * The unit of the rules that have a `check`, or `null` when there is none. `log` receives, when
 * `debug` is on, one line for each call whose argument is not read.
 */
export function createConstantCalls(
  declared: readonly GwenConstantCall[],
  debug: boolean,
  log: (line: string) => void,
): (GwenSourceTransform & NamedUnit) | null {
  const rules = declared.filter((rule) => rule.check !== undefined);
  if (rules.length === 0) return null;
  return {
    name: CONSTANT_CALLS_UNIT,
    // A project barrel can re-export the function of a kit with `export *`.
    terminalSources: collectTerminalSources(
      rules.map(({ name, call, from }) => ({ name, terminalSources: { [from]: [call] } })),
    ),
    run(program, ctx) {
      walk(program, {
        enter(node) {
          if (node.type !== "CallExpression") return;
          const callee = unwrapped(node.callee);
          // `level(a)(b)` is no call of `level`: only the name of the function, or its member.
          if (callee.type !== "Identifier" && callee.type !== "MemberExpression") return;
          const binding = ctx.resolveImport(callee);
          if (binding === null) return;
          for (const rule of rules) {
            if (rule.call !== binding.imported || rule.from !== binding.source) continue;
            checkCall(rule, node, ctx, (why) => {
              if (!debug) return;
              const file = ctx.id.startsWith(`${ctx.root}/`)
                ? ctx.id.slice(ctx.root.length + 1)
                : ctx.id;
              const { line } = lineColumn(ctx.code, node.start);
              log(`[${CONSTANT_CALLS_UNIT}] not checked ${file}:${line} (${rule.name}): ${why}`);
            });
          }
        },
      });
      return [];
    },
  };
}
