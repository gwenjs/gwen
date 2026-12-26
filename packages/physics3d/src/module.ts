/**
 * @file GWEN Module for @gwenjs/physics3d.
 *
 * Import the module in `gwen.config.ts` and call it with its options.
 *
 * ```ts
 * import physics3d from '@gwenjs/physics3d/module'
 *
 * export default defineConfig({
 *   modules: [physics3d({ gravity: { x: 0, y: -9.81, z: 0 } })],
 * })
 * ```
 */

import { defineGwenModule } from "@gwenjs/kit/module";
import { definePhysicsModule } from "@gwenjs/physics-core/module";
import type { GwenFeatureDeclaration } from "@gwenjs/schema";
import { checkPhysics3DConfig } from "./config";
import type { Physics3DConfig } from "./types/config";
import {
  bvhPrebakeTransform,
  physics3dVitePlugin,
  type GwenPhysics3DPluginOptions,
} from "./vite-plugin";
import {
  gwenPhysics3DOptimizerPlugin,
  type GwenPhysics3DOptimizerOptions,
} from "./query-warning/optimizer";
import type {} from "./augment";

export { physics3dVitePlugin, gwenPhysics3DOptimizerPlugin };
export type { GwenPhysics3DPluginOptions, GwenPhysics3DOptimizerOptions };

const defaults = {
  gravity: { x: 0, y: -9.81, z: 0 },
};

const physics = definePhysicsModule<Physics3DConfig>({
  name: "@gwenjs/physics3d",
  configKey: "physics3d",
  coreBuild: { id: "physics3d" },
  defaults,
  plugin: { src: "@gwenjs/physics3d", export: "Physics3DPlugin" },
  vitePlugin: (options) => {
    const viteOptions: GwenPhysics3DPluginOptions =
      options.vite?.bvhPrebake !== undefined ? { bvhPrebake: options.vite.bvhPrebake } : {};
    return { ...physics3dVitePlugin(viteOptions) };
  },
  sourceTransforms: (options) => (options.vite?.bvhPrebake === true ? [bvhPrebakeTransform] : []),
  autoImports: [
    { name: "usePhysics3D", from: "@gwenjs/physics3d" },
    { name: "useStaticBody", from: "@gwenjs/physics3d" },
    { name: "useDynamicBody", from: "@gwenjs/physics3d" },
    { name: "useBoxCollider", from: "@gwenjs/physics3d" },
    { name: "useSphereCollider", from: "@gwenjs/physics3d" },
    { name: "useCapsuleCollider", from: "@gwenjs/physics3d" },
    { name: "useMeshCollider", from: "@gwenjs/physics3d" },
    { name: "useConvexCollider", from: "@gwenjs/physics3d" },
    { name: "defineLayers", from: "@gwenjs/physics3d" },
    { name: "defineCollisions", from: "@gwenjs/physics3d" },
    { name: "onContact", from: "@gwenjs/physics3d" },
    { name: "onAnyContact", from: "@gwenjs/physics3d" },
    { name: "onContactEnd", from: "@gwenjs/physics3d" },
    { name: "useKinematicBody", from: "@gwenjs/physics3d" },
    { name: "useCharacterController", from: "@gwenjs/physics3d" },
    { name: "useCompoundCollider", from: "@gwenjs/physics3d" },
    { name: "useHeightfieldCollider", from: "@gwenjs/physics3d" },
    { name: "useBulkStaticBoxes", from: "@gwenjs/physics3d" },
    { name: "useRaycast", from: "@gwenjs/physics3d" },
    { name: "useShapeCast", from: "@gwenjs/physics3d" },
    { name: "useOverlap", from: "@gwenjs/physics3d" },
    { name: "useJoint", from: "@gwenjs/physics3d" },
  ],
});

/** The worker that builds the BVH of a big mesh ships only when the game can add a mesh. */
const MESH_WORKER: GwenFeatureDeclaration = {
  name: "physics3dMeshWorker",
  flag: "__GWEN_PHYSICS3D_MESH_WORKER__",
  uses: [
    { import: "useMeshCollider", from: "@gwenjs/physics3d" },
    // The raw service can add a mesh too, but a reach of it proves none.
    { import: "usePhysics3D", from: "@gwenjs/physics3d", doubt: true },
    { service: "physics3d" },
  ],
  // `@gwenjs/schema` lists "physics3d" among the hook namespaces: not a reach of the service.
  packages: ["@gwenjs/schema"],
};

/**
 * GWEN module for the Physics 3D plugin.
 */
export default defineGwenModule<Physics3DConfig>({
  meta: physics.meta,
  defaults,
  features: [MESH_WORKER],
  validate: checkPhysics3DConfig,
  setup: (options, kit) => physics.setup(options, kit),
});
