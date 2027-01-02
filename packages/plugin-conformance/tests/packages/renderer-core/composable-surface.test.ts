/**
 * @file Composable surface of the main entry of @gwenjs/renderer-core (#75, P-75-4).
 *
 * Every `use*` and `on*` function export must throw `GwenContextError` outside a
 * context, and every other function export must follow a prefix rule or sit in
 * the allow record below, each with its reason.
 */

import { runComposableSurfaceSuite } from "@gwenjs/plugin-conformance";
import * as rendererCore from "@gwenjs/renderer-core";

const ALLOW: Readonly<Record<string, string>> = {
  BrowserSizeProvider: "size provider factory, named after the provider",
  RenderHostPlugin: "plugin factory, named after the plugin",
  ScreenPlugin: "plugin factory, named after the plugin",
  checkHexColor: "development check of a value, not a composable",
  checkLook: "development check of the numbers of a look, not a composable",
  forgetPicture: "takes the engine as its first argument, not a composable",
  getPictureName: "a short name of a picture url, for a message, not a composable",
  indexedDbStorage: "SaveStorage factory, named after the store it keeps texts in",
  isSvgPicture: "a question on a loaded picture, not a composable",
  pictureOf: "takes the engine as its first argument, not a composable",
  StaticSizeProvider: "size provider factory, named after the provider",
  readCameraPose: "takes the engine as its first argument, not a composable",
  screenToRay: "a query of a point of the game, called in callbacks, not a composable",
  screenToWorld: "a query of a point of the game, called in callbacks, not a composable",
  writeBackdropCells: "writes in an object of the caller, a rule of a renderer, not a composable",
  writeBackdropOrigin: "writes in an object of the caller, a rule of a renderer, not a composable",
  writeCameraViews: "takes the engine as its first argument, not a composable",
  writeViewportRect: "takes the engine as its first argument, not a composable",
};

runComposableSurfaceSuite(rendererCore, { allow: Object.keys(ALLOW) });
