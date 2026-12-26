/**
 * @file GWEN Module for @gwenjs/physics2d.
 *
 * Import the module in `gwen.config.ts` and call it with its options.
 *
 * ```ts
 * import physics2d from '@gwenjs/physics2d/module'
 *
 * export default defineConfig({
 *   modules: [physics2d({ pixelsPerMeter: 50 })],
 * })
 * ```
 */

import { createLayerInlineTransform, definePhysicsModule } from "@gwenjs/physics-core/module";
import { PHYSICS2D_DEFAULTS, checkPhysics2DConfig } from "./config";
import type { Physics2DConfig } from "./types/index";
import { physics2dVitePlugin } from "./vite-plugin";
import type {} from "./augment";

/**
 * GWEN module for the Physics 2D plugin.
 *
 * When installed via `gwen add @gwenjs/physics2d`, this module:
 * 1. Registers the physics2d runtime plugin.
 * 2. Adds `usePhysics2D`, `useRigidBody`, `useCollider` as auto-imports.
 * 3. Adds the physics2d Vite plugin.
 */

export default definePhysicsModule<Physics2DConfig>({
  name: "@gwenjs/physics2d",
  configKey: "physics2d",
  coreBuild: { id: "physics2d" },
  defaults: PHYSICS2D_DEFAULTS,
  validate: checkPhysics2DConfig,
  plugin: { src: "@gwenjs/physics2d", export: "Physics2DPlugin" },
  vitePlugin: () => ({ ...physics2dVitePlugin() }),
  sourceTransforms: () => [createLayerInlineTransform("@gwenjs/physics2d")],
  autoImports: [
    { name: "usePhysics2D", from: "@gwenjs/physics2d" },
    { name: "useRigidBody", from: "@gwenjs/physics2d" },
    { name: "useCollider", from: "@gwenjs/physics2d" },
    // RFC-04 additions:
    { name: "useStaticBody", from: "@gwenjs/physics2d" },
    { name: "useDynamicBody", from: "@gwenjs/physics2d" },
    { name: "useBoxCollider", from: "@gwenjs/physics2d" },
    { name: "useSphereCollider", from: "@gwenjs/physics2d" },
    { name: "useCapsuleCollider", from: "@gwenjs/physics2d" },
    { name: "usePolygonCollider", from: "@gwenjs/physics2d" },
    { name: "usePolylineCollider", from: "@gwenjs/physics2d" },
    { name: "defineLayers", from: "@gwenjs/physics2d" },
    { name: "defineCollisions", from: "@gwenjs/physics2d" },
    { name: "onContact", from: "@gwenjs/physics2d" },
    { name: "onAnyContact", from: "@gwenjs/physics2d" },
    { name: "onContactEnd", from: "@gwenjs/physics2d" },
    { name: "useKinematicBody", from: "@gwenjs/physics2d" },
    { name: "useCharacterController", from: "@gwenjs/physics2d" },
    { name: "useRaycast", from: "@gwenjs/physics2d" },
    { name: "useShapeCast", from: "@gwenjs/physics2d" },
    { name: "useOverlap", from: "@gwenjs/physics2d" },
    { name: "useJoint", from: "@gwenjs/physics2d" },
  ],
});
