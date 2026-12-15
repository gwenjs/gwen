/**
 * Plain JS: a consumer without types hands the `transform:2d` reader a value its type refuses.
 * The reader must throw `CORE:INVALID_ENTITY_ID` itself, with no helper standing between the call and the reader.
 */
import { describe, expect, it } from "vitest";

import { createRealEngine } from "@gwenjs/core/testing";

function readerOf(engine) {
  const reader = engine.tryInject("transform:2d");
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

describe("transform:2d reader guards on real wasm, called from JS", () => {
  it("track of a non-bigint id throws CORE:INVALID_ENTITY_ID", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 8 });
    try {
      const reader = readerOf(handle.engine);
      const error = caught(() => reader.track(3));
      expect(error).toMatchObject({ code: "CORE:INVALID_ENTITY_ID" });
    } finally {
      await handle.dispose();
    }
  });

  it("track of a non-bigint id on a stopped engine reports the id error first", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 8 });
    try {
      const reader = readerOf(handle.engine);
      await handle.dispose();
      const error = caught(() => reader.track(3));
      expect(error).toMatchObject({ code: "CORE:INVALID_ENTITY_ID" });
      expect(error).not.toHaveProperty("reason");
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
      expect(error).toHaveProperty(
        "message",
        "[entityIndex()] EntityId must be a bigint.\nSee https://gwenjs.github.io/gwen/api/errors#core-invalid-entity-id (CORE:INVALID_ENTITY_ID)",
      );
    } finally {
      await handle.dispose();
    }
  });
});
