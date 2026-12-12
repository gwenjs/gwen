import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { GwenContextError, GwenContextErrorCodes } from "../../src/engine/context.js";
import { useEngine } from "../../src/engine/engine-local.js";
import * as testing from "../../src/testing.js";
import type { RealEngineHandle } from "../../src/testing.js";

const { createRealEngine } = testing;

function outsideError(): unknown {
  try {
    useEngine();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("active engine through the testing entry", () => {
  let first: RealEngineHandle;
  let second: RealEngineHandle;

  beforeAll(async () => {
    first = await createRealEngine({ variant: "light", maxEntities: 4 });
    second = await createRealEngine({ variant: "light", maxEntities: 4 });
  });

  afterEach(() => {
    testing.clearActiveEngine();
  });

  afterAll(async () => {
    await first.dispose();
    await second.dispose();
  });

  it("setActiveEngine makes useEngine return the engine and a second set replaces it", () => {
    expect(typeof testing.setActiveEngine).toBe("function");
    testing.setActiveEngine(first.engine);
    expect(useEngine()).toBe(first.engine);
    testing.setActiveEngine(second.engine);
    expect(useEngine()).toBe(second.engine);
    testing.setActiveEngine(first.engine);
    testing.setActiveEngine(second.engine);
    expect(useEngine()).toBe(second.engine);
  });

  it("clearActiveEngine makes useEngine throw CORE:OUTSIDE_ENGINE_CONTEXT and is safe twice", () => {
    expect(typeof testing.clearActiveEngine).toBe("function");
    testing.clearActiveEngine();
    testing.clearActiveEngine();
    testing.setActiveEngine(first.engine);
    expect(useEngine()).toBe(first.engine);
    testing.clearActiveEngine();
    const error = outsideError();
    expect(error).toBeInstanceOf(GwenContextError);
    expect(error).toMatchObject({ code: GwenContextErrorCodes.OUTSIDE_ENGINE_CONTEXT });
    testing.clearActiveEngine();
    expect(outsideError()).toBeInstanceOf(GwenContextError);
  });
});

describe("teardown of the active engine", () => {
  let handle: RealEngineHandle;
  let setByPreviousTest = false;

  beforeAll(async () => {
    handle = await createRealEngine({ variant: "light", maxEntities: 4 });
  });

  afterEach(() => {
    testing.clearActiveEngine();
  });

  afterAll(async () => {
    await handle.dispose();
  });

  it("sets an engine and leaves it set for the teardown to clear", () => {
    expect(typeof testing.setActiveEngine).toBe("function");
    testing.setActiveEngine(handle.engine);
    expect(useEngine()).toBe(handle.engine);
    setByPreviousTest = true;
  });

  it("after clearActiveEngine in afterEach the next test sees no engine", () => {
    expect(setByPreviousTest).toBe(true);
    const error = outsideError();
    expect(error).toBeInstanceOf(GwenContextError);
    expect(error).toMatchObject({ code: "CORE:OUTSIDE_ENGINE_CONTEXT" });
  });
});
