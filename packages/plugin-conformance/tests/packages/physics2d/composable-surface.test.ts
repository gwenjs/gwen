/**
 * @file Composable surface of the main entry of @gwenjs/physics2d (#75, P-75-4).
 *
 * Every `use*` and `on*` function export must throw `GwenContextError` outside a
 * context, and every other function export must follow a prefix rule or sit in
 * the allow record below, each with its reason.
 */

import { runComposableSurfaceSuite } from "@gwenjs/plugin-conformance";
import * as physics2d from "@gwenjs/physics2d";

const ALLOW: Readonly<Record<string, string>> = {
  Physics2DPlugin: "plugin factory, named after the plugin",
  buildTilemapPhysicsChunks: "helper function, not a composable",
  castRay: "tree-shaken query that takes the physics service first, not a composable",
  castShape: "tree-shaken query that takes the physics service first, not a composable",
  linkGroups: "links two groups; it does not touch an engine",
  patchTilemapPhysicsChunk: "helper function, not a composable",
};

runComposableSurfaceSuite(physics2d, { allow: Object.keys(ALLOW) });
