/**
 * `physics3d:bvh-prebake` rewrites the arguments of `useMeshCollider` and `preloadMeshCollider`
 * when arg 0 is a relative `.glb` literal (`./` or `../`), or an identifier bound by `const` to
 * one visible at the call, in the same or an enclosing scope of the same module
 * (`const p = "./a.glb"`: the declaration stays, only the argument changes). A `let`, a
 * parameter, an import, a destructured name, and a name also declared with `var`, `enum`,
 * `namespace` or `import name =` in the module are not followed. The callee text stays.
 * One bake per distinct content and mesh name, whichever callee names it and whichever module
 * holds the call.
 *
 * Written on the public transform context only: `calls()` gives the callee and its arguments,
 * `resolveConstString` follows a `const` path, `emitAsset` writes the baked file.
 *
 * @module
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type {
  GwenAstArgument,
  GwenAstNode,
  GwenCallSite,
  GwenSourceRange,
  GwenSourceTransform,
  GwenTransformContext,
  GwenTransformEdit,
} from "@gwenjs/schema";
import { GwenError } from "@gwenjs/schema";
import { Physics3DErrorCodes } from "../errors/codes";

/**
 * What a baker rejects with when its tool does not start: the mesh is not the reason, `cause` is.
 * The unit tells the two apart by this class, never by a text.
 */
export class BakeToolStartError extends GwenError {
  /** What the load threw. */
  readonly reason: unknown;

  constructor(reason: unknown) {
    super(Physics3DErrorCodes.BVH_PREBAKE_FAILED, TOOL_DOWN, { cause: reason });
    this.reason = reason;
  }
}

const TOOL_DOWN = "The bake tool of @gwenjs/physics3d could not start.";

/** What the unit needs from its host: the baker, and the map the dev middleware serves from. */
export interface BvhPrebakeDeps {
  bake(glb: Uint8Array, mesh: string | undefined): Promise<Uint8Array>;
  assets: Map<string, Uint8Array>;
  /** Bakes started or done, by glb content and mesh name. Shared by every module of a run. */
  baked: Map<string, Promise<Uint8Array>>;
}

/** `collider` gets `{ __bvhUrl }`; `preload` gets the url string alone. */
type Form = "collider" | "preload";

const CALLEE_OF: Record<Form, string> = {
  collider: "useMeshCollider",
  preload: "preloadMeshCollider",
};

/** The one source that exports both callees. */
const CALLEE_SOURCE = "@gwenjs/physics3d";

/** Reason `emitAsset` throws with during serve: the dev server has no bundle to write to. */
const BUILD_ONLY_REASON = ":TRANSFORM_UNSUPPORTED";

interface Candidate {
  readonly call: GwenSourceRange;
  readonly form: Form;
  readonly rel: string;
  readonly mesh: string | undefined;
  /** Overwritten range: arg 0 up to the end of the options, or up to the `{` when keys stay. */
  readonly start: number;
  readonly end: number;
  /** True when the options keep a key after `mesh` is dropped: the object stays open. */
  readonly keepsOptions: boolean;
  /** The `mesh` property, removed next to the kept keys. */
  readonly meshProperty: GwenSourceRange | undefined;
}

interface MeshOptions {
  readonly mesh: string | undefined;
  readonly keepsOptions: boolean;
  readonly meshProperty: GwenSourceRange | undefined;
}

function isNode(value: unknown): value is GwenAstNode {
  if (typeof value !== "object" || value === null) return false;
  if (!("type" in value) || typeof value.type !== "string") return false;
  if (!("start" in value) || typeof value.start !== "number") return false;
  return "end" in value && typeof value.end === "number";
}

function nodeField(node: GwenAstNode, key: string): GwenAstNode | null {
  const value = node[key];
  return isNode(value) ? value : null;
}

function nodeList(node: GwenAstNode, key: string): readonly unknown[] {
  const value = node[key];
  return Array.isArray(value) ? value : [];
}

function isRelativeGlb(value: string): boolean {
  const nested = value.startsWith("../");
  const local = value.startsWith("./");
  if (!nested && !local) return false;
  return value.endsWith(".glb");
}

function staticKey(key: GwenAstNode | null): string | null {
  if (key === null) return null;
  if (key.type === "Identifier") return typeof key["name"] === "string" ? key["name"] : null;
  if (key.type === "Literal" && typeof key["value"] === "string") return key["value"];
  return null;
}

/**
 * `null` means the object is not a mesh option we can bake: a spread, a computed key, a
 * repeated `mesh`, or a `mesh` that is not a string literal.
 */
function readMeshOptions(argument: GwenAstNode): MeshOptions | null {
  if (argument.type !== "ObjectExpression") return null;
  const properties = nodeList(argument, "properties").filter(isNode);
  if (properties.length !== nodeList(argument, "properties").length) return null;
  let mesh: string | undefined;
  let meshIndex = -1;
  for (const [index, property] of properties.entries()) {
    if (property.type !== "Property") return null;
    if (property["computed"] === true) return null;
    if (staticKey(nodeField(property, "key")) !== "mesh") continue;
    if (meshIndex >= 0) return null;
    const value = nodeField(property, "value");
    if (value === null || value.type !== "Literal" || typeof value["value"] !== "string") {
      return null;
    }
    mesh = value["value"];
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
function readGlbPath(first: GwenAstArgument, ctx: GwenTransformContext): string | undefined {
  if (first.kind === "string") return isRelativeGlb(first.value) ? first.value : undefined;
  if (first.kind !== "other" || first.node.type !== "Identifier") return undefined;
  const bound = ctx.resolveConstString(first.node);
  return bound !== undefined && isRelativeGlb(bound) ? bound : undefined;
}

function formOf(imported: string): Form | undefined {
  if (imported === CALLEE_OF.collider) return "collider";
  if (imported === CALLEE_OF.preload) return "preload";
  return undefined;
}

function isSpread(argument: GwenAstArgument): boolean {
  return argument.kind === "other" && argument.node.type === "SpreadElement";
}

function readCandidate(site: GwenCallSite, ctx: GwenTransformContext): Candidate | undefined {
  const binding = site.binding;
  if (binding === null || binding.source !== CALLEE_SOURCE) return undefined;
  const form = formOf(binding.imported);
  if (form === undefined) return undefined;
  const args = site.arguments;
  if (args.length === 0 || args.length > 2) return undefined;
  if (args.some(isSpread)) return undefined;
  const first = args[0];
  if (first === undefined) return undefined;
  const literal = readGlbPath(first, ctx);
  if (literal === undefined) return undefined;
  const second = args[1];
  const whole = { call: site, form, rel: literal, keepsOptions: false, meshProperty: undefined };
  if (second === undefined) {
    return { ...whole, mesh: undefined, start: first.start, end: first.end };
  }
  if (second.kind !== "other") return undefined;
  const read = readMeshOptions(second.node);
  if (read === null) return undefined;
  if (!read.keepsOptions) {
    return { ...whole, mesh: read.mesh, start: first.start, end: second.end };
  }
  if (form === "preload") return undefined;
  return {
    call: site,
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
 * `mesh` property is removed. No edit covers a kept value, so it stays as written.
 */
function editsFor(candidate: Candidate, name: string): GwenTransformEdit[] {
  if (candidate.form === "preload") {
    const text = urlExpression(name);
    return [{ kind: "overwrite", start: candidate.start, end: candidate.end, text }];
  }
  const url = `__bvhUrl: ${urlExpression(name)}`;
  if (!candidate.keepsOptions) {
    return [{ kind: "overwrite", start: candidate.start, end: candidate.end, text: `{ ${url} }` }];
  }
  const edits: GwenTransformEdit[] = [
    { kind: "overwrite", start: candidate.start, end: candidate.end, text: `{ ${url},` },
  ];
  if (candidate.meshProperty !== undefined) {
    edits.push({
      kind: "remove",
      start: candidate.meshProperty.start,
      end: candidate.meshProperty.end,
    });
  }
  return edits;
}

function readGlb(abs: string): Uint8Array {
  const data = readFileSync(abs);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

function failBake(
  ctx: GwenTransformContext,
  call: GwenSourceRange,
  rel: string,
  caught: unknown,
): never {
  if (caught instanceof BakeToolStartError) {
    ctx.raise(Physics3DErrorCodes.BVH_PREBAKE_FAILED, call, TOOL_DOWN, {
      composable: "gwen",
      hint: "Install @gwenjs/physics3d again.",
      cause: caught.reason,
    });
  }
  ctx.raise(Physics3DErrorCodes.BVH_PREBAKE_FAILED, call, `BVH pre-bake failed for ${rel}.`, {
    composable: "gwen",
    hint: "Export the mesh as triangles; see the physics3d docs.",
    cause: caught,
  });
}

/** Writes the baked file into the bundle. A dev server has none: it serves `assets` instead. */
function emitBaked(ctx: GwenTransformContext, name: string, bytes: Uint8Array): void {
  try {
    ctx.emitAsset(name, bytes);
  } catch (caught) {
    if (caught instanceof GwenError && caught.code.endsWith(BUILD_ONLY_REASON)) return;
    throw caught;
  }
}

function collectCandidates(ctx: GwenTransformContext): Candidate[] {
  const candidates: Candidate[] = [];
  // A matched call hides the calls inside its arguments, as a skipped subtree does.
  let hiddenUntil = -1;
  for (const site of ctx.calls()) {
    if (site.start < hiddenUntil) continue;
    const found = readCandidate(site, ctx);
    if (found === undefined) continue;
    candidates.push(found);
    hiddenUntil = site.end;
  }
  return candidates;
}

/** One bake per key: a second module waits for the first. A failed bake is not kept. */
function bakeOnce(
  deps: BvhPrebakeDeps,
  key: string,
  glb: Uint8Array,
  mesh: string | undefined,
): Promise<Uint8Array> {
  const known = deps.baked.get(key);
  if (known !== undefined) return known;
  const started = deps.bake(glb, mesh);
  deps.baked.set(key, started);
  started.catch(() => deps.baked.delete(key));
  return started;
}

/**
 * Builds the `physics3d:bvh-prebake` unit.
 *
 * @param deps - The baker and the map of baked files the dev middleware serves.
 * @returns The unit the 3D module registers when `vite.bvhPrebake` is true.
 */
export function createBvhPrebakeTransform(deps: BvhPrebakeDeps): GwenSourceTransform {
  return {
    name: "physics3d:bvh-prebake",
    // A barrel `export *` of the package binds the two calls to it.
    terminalSources: { [CALLEE_SOURCE]: [CALLEE_OF.collider, CALLEE_OF.preload] },
    async run(_program, ctx) {
      const seen = new Map<string, string>();
      const edits: GwenTransformEdit[] = [];
      for (const candidate of collectCandidates(ctx)) {
        const abs = resolve(dirname(ctx.id), candidate.rel);
        if (!existsSync(abs)) {
          ctx.raise(
            Physics3DErrorCodes.BVH_PREBAKE_FAILED,
            candidate.call,
            `${CALLEE_OF[candidate.form]}: ${abs} does not exist.`,
            { composable: "gwen", hint: "Check the path relative to the importing file." },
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
          bytes = await bakeOnce(deps, key, glb, candidate.mesh);
        } catch (caught) {
          failBake(ctx, candidate.call, candidate.rel, caught);
        }
        const name = assetFileName(bytes);
        seen.set(key, name);
        deps.assets.set(name, bytes);
        emitBaked(ctx, name, bytes);
        edits.push(...editsFor(candidate, name));
      }
      return edits;
    },
  };
}
