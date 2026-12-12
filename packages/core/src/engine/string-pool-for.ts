/**
 * @file The string pools of one engine.
 *
 * `StringPoolManager` is a kernel class. The per-engine slot that holds one sits here, in the
 * engine layer, because it keys on the engine.
 *
 * @module
 */

import type { GwenPluginEngine } from "@gwenjs/schema";
import { StringPoolManager } from "../utils/string-pool.js";
import { createEngineLocal } from "./engine-local.js";

const stringPools = createEngineLocal(() => new StringPoolManager(false));

/** The string pools owned by `engine`. Created on first access and released by `stop()`. */
export function stringPoolFor(engine: GwenPluginEngine): StringPoolManager {
  return stringPools.get(engine);
}
