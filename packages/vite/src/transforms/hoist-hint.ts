/**
 * The dev warning `VITE:CHUNK_LOOP_NOT_HOISTED` of `gwen:hoist-chunk-columns`: a row loop that
 * the unit refuses with P3 or P5 and that reads `C.get(...)` on each row, outside a call. The
 * text of each precondition is general: it holds for every construct that fails it. Nothing here
 * edits.
 */

import type { ForStatement } from "oxc-parser";
import { ViteErrorCodes } from "../errors.generated.js";
import { walk, type WalkerThisContextEnter } from "../oxc/index.js";
import { lineColumn } from "../pipeline/parse.js";
import type { TransformContext } from "../pipeline/types.js";
import type { Env } from "./hoist-allow-list.js";
import { chunkGetObject, isChunkRef } from "./hoist-allow-list.js";
import { runsNoUserCode } from "./hoist-opaque-calls.js";

/** One refused row loop, the chunk it reads and the construct that refuses it. */
export interface Hint {
  readonly loop: ForStatement;
  readonly chunk: string;
  readonly precondition: "P3" | "P5";
  readonly at: NonNullable<Env["refused"]>;
}

/** True when a row of `loop` reads `C.get(...)` outside a call that runs user code. */
function readsPerRow(env: Env, loop: ForStatement): boolean {
  let found = false;
  for (const part of [loop.test, loop.update, loop.body]) {
    if (part === null) continue;
    walk(part, {
      enter(this: WalkerThisContextEnter, node) {
        if (node.type.includes("Function")) return this.skip();
        if (node.type !== "CallExpression") return;
        const object = chunkGetObject(node, env.chunk);
        if (object !== null && isChunkRef(env, object)) found = true;
        else if (!runsNoUserCode(env, node)) this.skip();
      },
    });
  }
  return found;
}

/**
 * The hint of a refused row loop, or none when no row of it reads `C.get(...)`. P3 names its
 * first call; P5 the first in source order of the refused node and the refused call.
 */
export function rowHints(env: Env, loop: ForStatement, precondition: Hint["precondition"]): Hint[] {
  const refused = precondition === "P3" ? [env.refused] : [env.refused, env.call];
  const found = refused.filter((node) => node !== undefined);
  const [at] = found.sort((left, right) => left.start - right.start);
  if (at === undefined || !readsPerRow(env, loop)) return [];
  return [{ loop, chunk: env.chunk, precondition, at }];
}

function textOf(precondition: Hint["precondition"], chunk: string): { what: string; fix: string } {
  const optOut = 'or put "// @gwen-no-optimize" above the loop.';
  if (precondition === "P3") {
    return {
      what: "is not a column read the hoist can move",
      fix:
        `call get on the loop's "${chunk}" only as ${chunk}.get(Def), with Def in the useQuery ` +
        `array and an import or a module const, and rename any other "${chunk}"; ${optOut}`,
    };
  }
  return {
    what: "is not a form the hoist reads in a row loop",
    fix:
      "write the loop without it (for example, read a value before the loop, or move the work into " +
      `a function that the loop calls), ${optOut}`,
  };
}

/** The refused construct on one line, without its semicolon, cut to 60 characters. */
function quoteOf(code: string, at: Hint["at"]): string {
  const lines = code.slice(at.start, at.end).split("\n");
  const line = lines.map((part) => part.trim()).join(" ");
  const source = line.endsWith(";") ? line.slice(0, -1) : line;
  return source.length > 60 ? `${source.slice(0, 57)}...` : source;
}

/** Warns at the `for`, with the source of the refused construct. Silent in production. */
export function warnRow(ctx: TransformContext, { loop, chunk, precondition, at }: Hint): void {
  if (process.env["NODE_ENV"] === "production") return;
  const line = lineColumn(ctx.code, at.start).line;
  const { what, fix } = textOf(precondition, chunk);
  ctx.warn(
    ViteErrorCodes.CHUNK_LOOP_NOT_HOISTED,
    loop,
    `The row loop reads ${chunk}.get() on every row: line ${line}, "${quoteOf(ctx.code, at)}" ${what}.`,
    { hint: fix },
  );
}
