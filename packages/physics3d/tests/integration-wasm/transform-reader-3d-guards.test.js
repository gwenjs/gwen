/**
 * Plain JS: a consumer without types hands the `transform:3d` reader a value its type refuses.
 * The reader must throw its own typed error, with no helper standing between the call and the reader.
 */
import { describe, expect, it } from "vitest";

import { createRealEngine } from "@gwenjs/core/testing";

const DOCS = "https://gwenjs.github.io/gwen/api/errors#core-transform-ref-invalid";

function sample() {
  return {
    x: -1,
    y: -1,
    z: -1,
    qx: -1,
    qy: -1,
    qz: -1,
    qw: -1,
    scaleX: -1,
    scaleY: -1,
    scaleZ: -1,
  };
}

function readerOf(engine) {
  const reader = engine.tryInject("transform:3d");
  expect(reader).toBeDefined();
  return reader;
}

function caught(run) {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** `[GWEN] what`, the `Fix:` line in a dev build only, then `See <docs> (<code>)`. */
function messageOf(what, fix) {
  const fixLine = __GWEN_DEV__ ? `\nFix: ${fix}` : "";
  return `[GWEN] ${what}${fixLine}\nSee ${DOCS} (CORE:TRANSFORM_REF_INVALID)`;
}

const BIGINT_MESSAGE =
  "[entityIndex()] EntityId must be a bigint.\nSee https://gwenjs.github.io/gwen/api/errors#core-invalid-entity-id (CORE:INVALID_ENTITY_ID)";

describe("transform:3d reader guards on real wasm, called from JS", () => {
  it("a ref of the 2D reader throws foreign-engine on the 3D reader", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 8, physicsHz: 30 });
    try {
      const reader = readerOf(handle.engine);
      const reader2d = handle.engine.tryInject("transform:2d");
      expect(reader2d).toBeDefined();
      const ref2d = reader2d.track(handle.engine.createEntity());
      const error = caught(() => reader.read(ref2d, sample()));
      expect(error).toMatchObject({
        code: "CORE:TRANSFORM_REF_INVALID",
        reason: "foreign-engine",
      });
      expect(error).toHaveProperty(
        "message",
        messageOf(
          "TransformReader3D.read() got a ref tracked on another engine",
          "Read a ref with the reader of the engine that tracked it.",
        ),
      );
    } finally {
      await handle.dispose();
    }
  });

  it("has of a non-bigint id throws CORE:INVALID_ENTITY_ID", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 8 });
    try {
      const reader = readerOf(handle.engine);
      const error = caught(() => reader.has(3));
      expect(error).toMatchObject({ code: "CORE:INVALID_ENTITY_ID" });
      expect(error).toHaveProperty("message", BIGINT_MESSAGE);
    } finally {
      await handle.dispose();
    }
  });

  it("has of a non-bigint id after stop still throws CORE:INVALID_ENTITY_ID", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 8 });
    try {
      const reader = readerOf(handle.engine);
      await handle.dispose();
      const error = caught(() => reader.has(3));
      expect(error).toMatchObject({ code: "CORE:INVALID_ENTITY_ID" });
    } finally {
      await handle.dispose();
    }
  });
});
