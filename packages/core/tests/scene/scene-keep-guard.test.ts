/** @file Dev: a scene that sets both `keepAlive` and `overlay` is refused at definition. */

import { describe, expect, it } from "vitest";

import { CoreErrorCodes } from "../../src/errors.generated.js";
import { defineScene } from "../../src/scene-entry.js";
import type { SceneOptions } from "../../src/scene-entry.js";

// The literal `{ keepAlive: true, overlay: "modal" }` no longer compiles: the type refuses it.
// A `SceneOptions` variable still reaches the dev check.
const both: SceneOptions = { keepAlive: true, overlay: "modal" };

describe("keepAlive guard", () => {
  it.runIf(__GWEN_DEV__)("keepAlive with overlay throws", () => {
    const thrown = (() => {
      try {
        defineScene("Both", () => {}, both);
        return undefined;
      } catch (error) {
        return error;
      }
    })();

    expect(thrown).toMatchObject({
      code: CoreErrorCodes.SCENE_KEEPALIVE_OVERLAY,
      message: expect.stringContaining(
        'Scene "Both" sets both keepAlive and overlay. An overlay is never kept.',
      ),
    });
  });
});
