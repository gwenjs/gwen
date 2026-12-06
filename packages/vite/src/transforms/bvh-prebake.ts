/**
 * `gwen:bvh-prebake` rewrites the arguments of `useMeshCollider` and `preloadMeshCollider` when
 * arg 0 is a relative `.glb` literal (`./` or `../`), or an identifier bound by `const` to one
 * visible at the call, in the same or an enclosing scope of the same module
 * (`const p = "./a.glb"`: the declaration stays, only the argument changes). A `let`, a
 * parameter, an import, a destructured name, and a name also declared with `var`, `enum`,
 * `namespace` or `import name =` in the module are not followed. The callee text stays.
 * One bake per distinct content and mesh name during a run, whichever callee names it.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Argument, CallExpression, Program, PropertyKey } from "oxc-parser";
import { walk, type WalkerThisContextEnter } from "../oxc/index.js";
import { ViteErrorCodes } from "../error-codes.js";
import type { GwenSourceTransform, TransformContext, TransformEdit } from "../pipeline/types.js";

export interface BvhPrebakeDeps {
  bake(glb: Uint8Array, mesh: string | undefined): Promise<Uint8Array>;
  assets: Map<string, Uint8Array>;
}

interface SourceRange {
  readonly start: number;
  readonly end: number;
}

/** `collider` gets `{ __bvhUrl }`; `preload` gets the url string alone. */
type Form = "collider" | "preload";

const CALLEE_OF: Record<Form, string> = {
  collider: "useMeshCollider",
  preload: "preloadMeshCollider",
};

interface Candidate {
  readonly call: CallExpression;
  readonly form: Form;
  readonly rel: string;
  readonly mesh: string | undefined;
  /** Overwritten range: arg 0 up to the end of the options, or up to the `{` when keys stay. */
  readonly start: number;
  readonly end: number;
  /** True when the options keep a key after `mesh` is dropped: the object stays open. */
  readonly keepsOptions: boolean;
  /** The `mesh` property, removed next to the kept keys. */
  readonly meshProperty: SourceRange | undefined;
}

interface MeshOptions {
  readonly mesh: string | undefined;
  readonly keepsOptions: boolean;
  readonly meshProperty: SourceRange | undefined;
}

function isRelativeGlb(value: string): boolean {
  const nested = value.startsWith("../");
  const local = value.startsWith("./");
  if (!nested && !local) return false;
  return value.endsWith(".glb");
}

function staticKey(key: PropertyKey): string | null {
  if (key.type === "Identifier") return key.name;
  if (key.type === "Literal" && typeof key.value === "string") return key.value;
  return null;
}

/**
 * `null` means the object is not a mesh option we can bake: a spread, a computed key, a
 * repeated `mesh`, or a `mesh` that is not a string literal.
 */
function readMeshOptions(argument: Argument): MeshOptions | null {
  if (argument.type !== "ObjectExpression") return null;
  const { properties } = argument;
  let mesh: string | undefined;
  let meshIndex = -1;
  for (const [index, property] of properties.entries()) {
    if (property.type !== "Property") return null;
    if (property.computed) return null;
    if (staticKey(property.key) !== "mesh") continue;
    if (meshIndex >= 0) return null;
    if (property.value.type !== "Literal" || typeof property.value.value !== "string") return null;
    mesh = property.value.value;
    meshIndex = index;
  }
  const keepsOptions = properties.length - (meshIndex < 0 ? 0 : 1) > 0;
  const property = properties[meshIndex];
  if (property === undefined) return { mesh, keepsOptions, meshProperty: undefined };
  const next = properties[meshIndex + 1];
  if (next !== undefined) {
    return { mesh, keepsOptions, meshProperty: { start: property.start, end: next.start } };
  }
  const previous = properties[meshIndex - 1];
  if (previous === undefined) return { mesh, keepsOptions, meshProperty: undefined };
  return { mesh, keepsOptions, meshProperty: { start: previous.end, end: property.end } };
}

/**
 * The relative `.glb` path of arg 0, for every callee: a string literal, or an identifier that
 * the scope resolves to a `const` holding one. One place to widen the accepted shapes.
 */
function readGlbPath(first: Argument, ctx: TransformContext): string | undefined {
  if (first.type === "Identifier") {
    const bound = ctx.resolveConstString(first);
    return bound !== undefined && isRelativeGlb(bound) ? bound : undefined;
  }
  if (first.type !== "Literal") return undefined;
  if (typeof first.value !== "string") return undefined;
  return isRelativeGlb(first.value) ? first.value : undefined;
}

function formOf(callee: string | null): Form | undefined {
  if (callee === "useMeshCollider") return "collider";
  if (callee === "preloadMeshCollider") return "preload";
  return undefined;
}

function readCandidate(node: CallExpression, ctx: TransformContext): Candidate | undefined {
  const form = formOf(ctx.resolveCallee(node));
  if (form === undefined) return undefined;
  if (node.arguments.length === 0 || node.arguments.length > 2) return undefined;
  for (const argument of node.arguments) {
    if (argument.type === "SpreadElement") return undefined;
  }
  const first = node.arguments[0];
  if (first === undefined) return undefined;
  const literal = readGlbPath(first, ctx);
  if (literal === undefined) return undefined;
  const second = node.arguments[1];
  const whole = { call: node, form, rel: literal, keepsOptions: false, meshProperty: undefined };
  if (second === undefined) {
    return { ...whole, mesh: undefined, start: first.start, end: first.end };
  }
  const read = readMeshOptions(second);
  if (read === null) return undefined;
  if (!read.keepsOptions) {
    return { ...whole, mesh: read.mesh, start: first.start, end: second.end };
  }
  if (form === "preload") return undefined;
  return {
    call: node,
    form,
    rel: literal,
    mesh: read.mesh,
    start: first.start,
    end: second.start + 1,
    keepsOptions: true,
    meshProperty: read.meshProperty,
  };
}

/**
 * The url the runtime fetches: Vite's `base` plus the file name. A build replaces
 * `import.meta.env.BASE_URL` with the resolved `base` literal and the dev server defines it, so
 * the url honours `base` (`/game/`, a CDN url, `./`). An absolute `base` reaches the asset from
 * any page; a relative `base` (`./`, `""`) resolves against the page. Both forms write this same
 * text, so one baked file is one cache key in `bvhCaches`.
 */
function urlExpression(name: string): string {
  return `import.meta.env.BASE_URL + ${JSON.stringify(name)}`;
}

function assetFileName(bytes: Uint8Array): string {
  return `bvh-${createHash("md5").update(bytes).digest("hex").slice(0, 8)}.bin`;
}

/**
 * Options that keep a key leave the object open: the overwrite stops at its `{`, and only the
 * `mesh` property is removed. No edit covers a kept value, so `gwen:layer-inline` can still
 * rewrite `Layers.x` there.
 */
function editsFor(candidate: Candidate, name: string): TransformEdit[] {
  if (candidate.form === "preload") {
    const text = urlExpression(name);
    return [{ kind: "overwrite", start: candidate.start, end: candidate.end, text }];
  }
  const url = `__bvhUrl: ${urlExpression(name)}`;
  if (!candidate.keepsOptions) {
    return [{ kind: "overwrite", start: candidate.start, end: candidate.end, text: `{ ${url} }` }];
  }
  const edits: TransformEdit[] = [
    { kind: "overwrite", start: candidate.start, end: candidate.end, text: `{ ${url},` },
  ];
  if (candidate.meshProperty !== undefined)
    edits.push({ kind: "remove", ...candidate.meshProperty });
  return edits;
}

function readGlb(abs: string): Uint8Array {
  const data = readFileSync(abs);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

function failBake(
  ctx: TransformContext,
  call: CallExpression,
  rel: string,
  caught: unknown,
): never {
  ctx.raise(
    ViteErrorCodes.BVH_PREBAKE_FAILED,
    call,
    `BVH pre-bake failed for ${rel}.`,
    "Export the mesh as triangles; see the physics3d docs.",
    caught,
  );
}

function collectCandidates(program: Program, ctx: TransformContext): Candidate[] {
  const candidates: Candidate[] = [];
  walk(program, {
    enter(this: WalkerThisContextEnter, node) {
      if (node.type !== "CallExpression") return;
      const found = readCandidate(node, ctx);
      if (found === undefined) return;
      candidates.push(found);
      this.skip();
    },
  });
  return candidates;
}

export function createBvhPrebakeTransform(deps: BvhPrebakeDeps): GwenSourceTransform {
  return {
    name: "gwen:bvh-prebake",
    async run(program, ctx) {
      const seen = new Map<string, string>();
      const edits: TransformEdit[] = [];
      for (const candidate of collectCandidates(program, ctx)) {
        const abs = resolve(dirname(ctx.id), candidate.rel);
        if (!existsSync(abs)) {
          ctx.raise(
            ViteErrorCodes.BVH_PREBAKE_FAILED,
            candidate.call,
            `${CALLEE_OF[candidate.form]}: ${abs} does not exist.`,
            "Check the path relative to the importing file.",
          );
        }
        let glb: Uint8Array;
        try {
          glb = readGlb(abs);
        } catch (caught) {
          failBake(ctx, candidate.call, candidate.rel, caught);
        }
        const digest = createHash("md5").update(glb).digest("hex");
        const meshKey = candidate.mesh === undefined ? "u" : `m${candidate.mesh}`;
        const key = `${digest}\0${meshKey}`;
        const cached = seen.get(key);
        if (cached !== undefined) {
          edits.push(...editsFor(candidate, cached));
          continue;
        }
        let bytes: Uint8Array;
        try {
          bytes = await deps.bake(glb, candidate.mesh);
        } catch (caught) {
          failBake(ctx, candidate.call, candidate.rel, caught);
        }
        const name = assetFileName(bytes);
        seen.set(key, name);
        deps.assets.set(name, bytes);
        ctx.emitFile?.({ type: "asset", fileName: name, source: bytes });
        edits.push(...editsFor(candidate, name));
      }
      return edits;
    },
  };
}
