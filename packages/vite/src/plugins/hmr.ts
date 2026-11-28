/**
 * Inert `gwen:hmr` sub-plugin. The real hook registers the accept unit on serve.
 */
import type { Plugin } from "vite";
import type { GwenTransformPipelineApi } from "../pipeline/transform-pipeline.js";

export function gwenHmrPlugin(_api: GwenTransformPipelineApi): Plugin {
  return { name: "gwen:hmr" };
}
