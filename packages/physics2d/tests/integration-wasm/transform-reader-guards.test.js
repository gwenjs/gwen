/**
 * The runtime guards of the `transform:2d` reader, called as a JS consumer calls them: with a
 * value the TypeScript types refuse. This file is plain JS on purpose, so no cast widens a type.
 */
import { createRealEngine } from "@gwenjs/core/testing";
import { describe, expect, it } from "vitest";

/** The `transform:2d` reader of `engine`. */
function readerOf(engine) {
  const reader = engine.tryInject("transform:2d");
  expect(reader).toBeDefined();
  if (reader === undefined) throw new Error("the engine does not provide transform:2d");
  return reader;
}

/** The error `run` throws, or `undefined`. */
function caught(run) {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("transform:2d reader guards on real wasm", () => {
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
      expect(typeof reader.has).toBe("function");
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
