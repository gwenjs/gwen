/// <reference types="node" />

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { GwenError } from "@gwenjs/schema";
import { CoreErrorCodes } from "../engine/engine-errors.js";
import type { CoreVariant } from "../engine/wasm-bridge-types.js";

function wasmRoots(): readonly [string, string, string] {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return [
    path.join(here, "../../wasm"),
    path.join(here, "../wasm"),
    path.join(here, "../../../wasm"),
  ];
}

/**
 * Folder of the built wasm artefacts: the `wasm` root, or the folder of one variant.
 * It only locates: it does not check that the folder exists.
 */
export function wasmArtifactDir(variant?: CoreVariant): string {
  const roots = wasmRoots();
  if (variant === undefined) {
    return roots.find((root) => existsSync(root)) ?? roots[0];
  }
  const dirs = roots.map((root) => path.join(root, variant));
  return dirs.find((dir) => existsSync(dir)) ?? path.join(roots[0], variant);
}

/**
 * Absolute path of one built artefact of `variant`.
 * @throws GwenError `CORE:WASM_LOAD_ERROR` when the file does not exist.
 */
export function wasmArtifactPath(variant: CoreVariant, fileName: string): string {
  const roots = wasmRoots();
  const found = roots
    .map((root) => path.join(root, variant, fileName))
    .find((candidate) => existsSync(candidate));
  if (found !== undefined) return found;
  throw new GwenError(
    CoreErrorCodes.WASM_LOAD_ERROR,
    `WASM artifact missing for variant "${variant}": ${path.join(roots[0], variant, fileName)}. Run pnpm build:wasm.`,
    { composable: "wasmArtifactPath" },
  );
}

/**
 * `file:` glue URL and `data:` wasm URL for the built binary of `variant`.
 * `setupGwen` does not resolve them on its own.
 * @throws GwenError `CORE:WASM_LOAD_ERROR` when an artefact is missing.
 */
export function nodeArtefactUrls(variant: CoreVariant): { jsUrl: string; wasmUrl: string } {
  const jsPath = wasmArtifactPath(variant, "gwen_core_factory.js");
  const wasmPath = wasmArtifactPath(variant, "gwen_core_bg.wasm");
  const wasmBytes = readFileSync(wasmPath);
  return {
    jsUrl: pathToFileURL(jsPath).href,
    wasmUrl: `data:application/wasm;base64,${wasmBytes.toString("base64")}`,
  };
}
