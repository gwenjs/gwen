import { describe, expect, it } from "vitest";

import { CoreErrorCodes, GwenContextError, useEngine } from "../../src/index.js";
import { engineContext } from "../../src/engine/context.js";
import { useScenes } from "../../src/scene-entry.js";
import { GwenError } from "@gwenjs/schema";

describe("outside engine context", () => {
  it("uses one code for useEngine and useScenes", () => {
    engineContext.unset();
    let fromEngine = "";
    try {
      useEngine();
    } catch (error) {
      fromEngine = error instanceof GwenContextError ? error.code : "";
    }

    let fromScenes = "";
    try {
      useScenes();
    } catch (error) {
      fromScenes = error instanceof GwenError ? error.code : "";
    }

    expect(fromEngine).toBe(fromScenes);
    expect(fromEngine).toBe(CoreErrorCodes.OUTSIDE_ENGINE_CONTEXT);
  });
});
