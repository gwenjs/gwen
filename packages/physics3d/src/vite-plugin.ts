/**
 * @file gwen:physics3d — dev middleware of the BVH pre-bake, and the baker. The prebake unit
 * `physics3d:bvh-prebake` is a unit of the physics module.
 */
import { createRequire } from "node:module";
import type { Plugin } from "vite";
import { GwenError } from "@gwenjs/schema";
import type { GwenSourceTransform } from "@gwenjs/schema";
import { Physics3DErrorCodes } from "./errors/codes";
import { BakeToolStartError, createBvhPrebakeTransform } from "./transforms/bvh-prebake";

/**
 * Options accepted by {@link physics3dVitePlugin}.
 */
export interface GwenPhysics3DPluginOptions {
  /**
   * Enable BVH pre-baking for `useMeshCollider('./file.glb')` and `preloadMeshCollider('./file.glb')`.
   * @default false
   */
  bvhPrebake?: boolean;
}

/** Given to a file that held `linkGroups`: it drops the links of its last run, in `physics-core`. */
const UNLINK = 'globalThis[Symbol.for("gwen.physicsUnlink")]?.(import.meta.url);';

/** The files that run as JavaScript. A stylesheet gets no line. */
const SCRIPTS = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"];

/**
 * A file that held `linkGroups` once gets {@link UNLINK} at each transform, on its first line: with
 * the last call gone, it still says that its links left. `?raw` and `?url` do not run a file.
 */
function unlinkOnReload(): (code: string, id: string) => { code: string; map: null } | null {
  const linking = new Set<string>();
  return (code, id) => {
    const file = stripQuery(id);
    if (file.includes("/node_modules/") || !SCRIPTS.some((end) => file.endsWith(end))) return null;
    const query = new URLSearchParams(id.slice(file.length));
    if (query.has("raw") || query.has("url")) return null;
    if (code.includes("linkGroups")) linking.add(file);
    return linking.has(file) ? { code: `${UNLINK}${code}`, map: null } : null;
  };
}

// ─── BVH pre-baking support ───────────────────────────────────────────────────

/**
 * The glue of the bake tool, from this file. The library build sets it to the copy it writes beside
 * `module.js`; from the sources, it is the output of `scripts/build-wasm-tools.sh`.
 */
declare const __PHYSICS3D_BAKE_GLUE__: string | undefined;

interface BakeTool {
  build_bvh_from_glb: (bytes: Uint8Array, name?: string) => Uint8Array;
}

function isBakeTool(value: unknown): value is BakeTool {
  if (typeof value !== "object" || value === null) return false;
  return "build_bvh_from_glb" in value && typeof value.build_bvh_from_glb === "function";
}

/** The tool once it started. A failed start is not kept. */
let buildToolsWasm: BakeTool | null = null;

/**
 * Injectable loader override for build-tools WASM — used in tests to inject a mock
 * without requiring the actual `build-tools/gwen_core.js` binary.
 * @internal
 */
let _buildToolsLoaderOverride: (() => Promise<BakeTool>) | null = null;

/**
 * Set a custom build-tools loader. Call it before a module that bakes is transformed.
 * Clears the module-level cache so the new loader is used on the next call.
 *
 * @param loader - Async factory returning a build-tools-like object.
 *
 * @internal Exported for unit tests only — do not call in production code.
 */
export function _setBuildToolsLoader(loader: () => Promise<BakeTool>): void {
  _buildToolsLoaderOverride = loader;
  buildToolsWasm = null; // reset so the new loader is picked up
  bakedByContent.clear(); // a bake of the old loader is not a bake of this one
}

/**
 * The CommonJS glue of `wasm-pack --target nodejs`, which reads its wasm when it loads.
 * `require`, not `import()`: Node keeps a failed import, so the next bake could not try again.
 */
function requireGlue(): unknown {
  const glue =
    typeof __PHYSICS3D_BAKE_GLUE__ === "string"
      ? __PHYSICS3D_BAKE_GLUE__
      : "../build-tools/gwen_core.js";
  return createRequire(import.meta.url)(glue);
}

/**
 * Loads the bake tool at the first bake, and keeps it.
 *
 * @internal
 */
async function getBuildTools(): Promise<BakeTool> {
  if (buildToolsWasm) return buildToolsWasm;
  let loaded: unknown;
  try {
    loaded = _buildToolsLoaderOverride ? await _buildToolsLoaderOverride() : requireGlue();
  } catch (caught) {
    throw new BakeToolStartError(caught);
  }
  if (!isBakeTool(loaded)) throw new BakeToolStartError("build_bvh_from_glb is not exported.");
  buildToolsWasm = loaded;
  return loaded;
}

const bakedAssets = new Map<string, Uint8Array>();
const bakedByContent = new Map<string, Promise<Uint8Array>>();

async function bakeWithBuildTools(
  bytes: Uint8Array,
  mesh: string | undefined,
): Promise<Uint8Array> {
  const tools = await getBuildTools();
  return tools.build_bvh_from_glb(bytes, mesh);
}

/**
 * The `physics3d:bvh-prebake` unit. The 3D module registers it when `vite.bvhPrebake` is true;
 * it shares `bakedAssets` with the dev middleware of {@link physics3dVitePlugin}.
 */
export const bvhPrebakeTransform: GwenSourceTransform = createBvhPrebakeTransform({
  bake: bakeWithBuildTools,
  assets: bakedAssets,
  baked: bakedByContent,
});

function stripQuery(url: string): string {
  const queryAt = url.indexOf("?");
  if (queryAt < 0) return url;
  return url.slice(0, queryAt);
}

function nameUnderBase(pathname: string, base: string): string | undefined {
  if (!pathname.startsWith(base)) return undefined;
  const name = pathname.slice(base.length);
  if (name.length === 0) return undefined;
  return name;
}

function isPipelineRegister(value: unknown): value is (unit: { readonly name: string }) => void {
  return typeof value === "function";
}

/** True when `gwen:transform-pipeline` is in the config and exposes its `register` api. */
function hasPipelineApi(plugins: readonly Plugin[]): boolean {
  for (const plugin of plugins) {
    if (plugin.name !== "gwen:transform-pipeline") continue;
    const candidate: unknown = plugin.api;
    if (typeof candidate !== "object" || candidate === null || !("register" in candidate)) {
      return false;
    }
    return isPipelineRegister(candidate.register);
  }
  return false;
}

/**
 * `gwen:physics3d` — Vite plugin for Physics 3D build-time optimizations.
 *
 * It registers no unit. The physics module registers `physics3d:bvh-prebake` when
 * `vite.bvhPrebake` is true, so a manual Vite config needs the module too. Layers are not inlined.
 * In serve, it makes a removed `linkGroups` call remove its link.
 *
 * - **BVH pre-baking** (opt-in via `bvhPrebake: true`): the dev middleware serves the baked files
 *   from memory. The unit `physics3d:bvh-prebake` rewrites a relative `useMeshCollider("./f.glb", options?)`
 *   to `{ __bvhUrl, ...options }` (no `mesh`), and `preloadMeshCollider("./f.glb", { mesh: "<name>" }?)`
 *   to the url. Both write `import.meta.env.BASE_URL` plus the asset name, so they honour Vite `base`.
 *
 * Registered automatically by the `physics3dModule` when added to the GWEN config.
 * Can also be added manually to a plain Vite config:
 *
 * @example
 * ```typescript
 * // vite.config.ts
 * import { gwen } from '@gwenjs/vite'
 * import { physics3dVitePlugin } from '@gwenjs/physics3d/module'
 *
 * export default {
 *   plugins: [gwen(), physics3dVitePlugin({ bvhPrebake: true })],
 * }
 * ```
 *
 * @param options - Plugin options.
 * @returns A Vite {@link Plugin} object.
 *
 * @since 1.0.0
 */
export function physics3dVitePlugin(options: GwenPhysics3DPluginOptions = {}): Plugin {
  const { bvhPrebake = false } = options;
  let assetBase = "/";
  let serving = false;
  const unlink = unlinkOnReload();

  return {
    name: "gwen:physics3d",

    configResolved(config) {
      assetBase = config.base;
      serving = config.command === "serve";
      if (!hasPipelineApi(config.plugins)) {
        throw new GwenError(
          Physics3DErrorCodes.VITE_PIPELINE_MISSING,
          "gwen:transform-pipeline is not in the Vite config.",
          {
            composable: "physics3dVitePlugin",
            hint:
              process.env["NODE_ENV"] !== "production"
                ? "Add gwen() from @gwenjs/vite before the physics plugin."
                : undefined,
          },
        );
      }
    },

    transform: (code, id) => (serving ? unlink(code, id) : null),

    configureServer(server) {
      if (!bvhPrebake) return;
      const base = assetBase;
      server.middlewares.use((req, res, next) => {
        if (req.method !== "GET") {
          next();
          return;
        }
        const url = req.url;
        if (typeof url !== "string") {
          next();
          return;
        }
        const name = nameUnderBase(stripQuery(url), base);
        if (name === undefined) {
          next();
          return;
        }
        const bytes = bakedAssets.get(name);
        if (bytes === undefined) {
          next();
          return;
        }
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.statusCode = 200;
        res.end(bytes);
      });
    },
  };
}
