/**
 * @file Test support for the `screenSizeProvider` runtime service.
 */
import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenEngineBase, GwenPlugin } from "@gwenjs/schema";
import { StaticSizeProvider } from "../../src/screen-size-providers.js";

/** A plugin named `name` that provides `screenSizeProvider` = a static `width` x `height`. */
export function sizeService(width: number, height: number, name = "test:size-service"): GwenPlugin {
  return definePlugin({ provides: ["screenSizeProvider"] }, () => ({
    name,
    setup(engine: GwenEngineBase) {
      engine.provide("screenSizeProvider", StaticSizeProvider({ width, height }));
    },
  }))();
}
