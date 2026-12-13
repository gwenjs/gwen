/**
 * WasmBridge tests
 *
 * WASM is mandatory — bridge methods throw if not initialized.
 * Tests with a mock use bridge._injectMock().
 *
 * Coverage:
 *   - Uninitialized bridge throws on all methods
 *   - Initialized bridge (mock) delegates correctly
 *   - SAB methods: allocSharedBuffer, syncTransformsToBuffer
 *   - getLinearMemory() returns null with mock, live WebAssembly.Memory with real module
 *   - Per-instance isolation and reset
 *   - Engine integration
 */

import { describe, it, expect, vi } from "vitest";
import { errorDocsUrl, GwenError } from "@gwenjs/schema";
import { toGwenWasmError, WasmBridgeImpl } from "../src/bridge/wasm-bridge";
import { CoreErrorCodes } from "../src/errors.generated";
import { GwenWasmError, GwenWasmPanicError } from "../src/core/error-classes/wasm";
import { createMockWasmEngine } from "./helpers/mock-wasm-engine";

// ── Without WASM (not initialized) ───────────────────────────────────────────

describe("WasmBridge — not initialized", () => {
  const bridge = new WasmBridgeImpl();

  it("isActive() returns false", () => {
    expect(bridge.isActive()).toBe(false);
  });

  it("engine() throws", () => {
    expect(() => bridge.engine()).toThrow("WASM");
  });

  it("createEntity() throws", () => {
    expect(() => bridge.createEntity()).toThrow("WASM");
  });

  it("deleteEntity() throws", () => {
    expect(() => bridge.deleteEntity(0, 0)).toThrow("WASM");
  });

  it("isAlive() throws", () => {
    expect(() => bridge.isAlive(0, 0)).toThrow("WASM");
  });

  it("countEntities() throws", () => {
    expect(() => bridge.countEntities()).toThrow("WASM");
  });

  it("registerComponent() throws", () => {
    expect(() => bridge.registerComponent(new Uint8Array([0]))).toThrow("WASM");
  });

  it("addComponent() throws", () => {
    expect(() => bridge.addComponent(0, 0, 1, new Uint8Array(4))).toThrow("WASM");
  });

  it("has no millisecond tick", () => {
    expect("tick" in bridge).toBe(false);
  });

  it("stats() throws", () => {
    expect(() => bridge.stats()).toThrow("WASM");
  });
});

// ── With injected mock ────────────────────────────────────────────────────────

describe("WasmBridge — with injected mock", () => {
  const bridge = new WasmBridgeImpl();
  const mock = createMockWasmEngine();
  bridge._injectMock(mock);

  it("isActive() returns true", () => {
    expect(bridge.isActive()).toBe(true);
  });

  it("engine() returns the mock", () => {
    expect(bridge.engine()).toBe(mock);
  });

  it("createEntity() delegates to mock", () => {
    const id = bridge.createEntity();
    expect(mock.create_entity).toHaveBeenCalled();
    expect(id).toEqual({ index: 0, generation: 0 });
  });

  it("createEntity maps a coded entity-limit error and stays usable", () => {
    const limitBridge = new WasmBridgeImpl();
    const limitMock = createMockWasmEngine();
    limitBridge._injectMock(limitMock);
    const cause = new Error("Entity limit reached: 4");
    (cause as Error & { code: string }).code = CoreErrorCodes.ENTITY_LIMIT_REACHED;
    limitMock.create_entity = vi.fn(() => {
      throw cause;
    });

    let caught: GwenWasmError | null = null;
    try {
      limitBridge.createEntity();
    } catch (e: unknown) {
      if (e instanceof GwenWasmError) caught = e;
      else throw e;
    }
    expect(caught).toBeInstanceOf(GwenWasmError);
    expect(caught).toBeInstanceOf(GwenError);
    expect(caught?.code).toBe(CoreErrorCodes.ENTITY_LIMIT_REACHED);
    expect(caught?.exportName).toBe("create_entity");
    expect(caught?.cause).toBe(cause);
    expect(limitBridge.countEntities()).toBe(0);
  });

  it("toGwenWasmError maps each core code and leaves other errors unchanged", () => {
    const poison = vi.fn();
    const codes = [
      CoreErrorCodes.ENTITY_LIMIT_REACHED,
      CoreErrorCodes.QUERY_CAPACITY_EXCEEDED,
      CoreErrorCodes.COMPONENT_TYPE_LIMIT_REACHED,
      CoreErrorCodes.INVALID_PARENT,
      CoreErrorCodes.INVALID_MAX_ENTITIES,
      CoreErrorCodes.BUFFER_LENGTH_MISMATCH,
      CoreErrorCodes.INVALID_SHARED_BUFFER,
      CoreErrorCodes.COMPONENT_WRITE_REJECTED,
    ] as const;
    for (const code of codes) {
      const cause = new Error(code);
      (cause as Error & { code: string }).code = code;
      const mapped = toGwenWasmError(cause, "add_component", poison);
      expect(mapped).toBeInstanceOf(GwenWasmError);
      expect(mapped).toMatchObject({ code, exportName: "add_component", cause });
    }
    expect(poison).not.toHaveBeenCalled();
    const other = new Error("boom");
    expect(toGwenWasmError(other, "add_component", poison)).toBe(other);
    const trap = new WebAssembly.RuntimeError("unreachable");
    const panicked = toGwenWasmError(trap, "tick", poison);
    expect(panicked).toBeInstanceOf(GwenWasmPanicError);
    expect(panicked).not.toBeInstanceOf(GwenWasmError);
    expect(poison).toHaveBeenCalledWith(trap);
  });

  it("maps CORE:STORAGE_INCONSISTENT onto GwenWasmError", () => {
    const poison = (): void => {};
    const code = CoreErrorCodes.STORAGE_INCONSISTENT;
    const cause = new Error("Storage inconsistent: site 1");
    (cause as Error & { code: string }).code = code;
    const mapped = toGwenWasmError(cause, "has_component", poison);
    expect(mapped).toBeInstanceOf(GwenWasmError);
    expect(mapped).toMatchObject({ code, exportName: "has_component", cause });
  });

  it("maps the chunk-store core codes onto GwenWasmError", () => {
    const poison = (): void => {};
    const codes = [
      CoreErrorCodes.COMPONENT_LAYOUT_INVALID,
      CoreErrorCodes.ARCHETYPE_LIMIT_REACHED,
      CoreErrorCodes.QUERY_INVALID,
    ] as const;
    for (const code of codes) {
      const cause = new Error(code);
      (cause as Error & { code: string }).code = code;
      const mapped = toGwenWasmError(cause, "register_component", poison);
      expect(mapped).toBeInstanceOf(GwenWasmError);
      expect(mapped).toMatchObject({ code, exportName: "register_component", cause });
    }
  });

  it("toGwenWasmError maps a PHYSICS2D code only when the caller accepts that prefix", () => {
    const poisoned: WebAssembly.RuntimeError[] = [];
    const poison = (cause: WebAssembly.RuntimeError): void => {
      poisoned.push(cause);
    };
    const cause = new Error("buffer vx length mismatch: expected 1, actual 2");
    (cause as Error & { code: string }).code = "PHYSICS2D:BUFFER_LENGTH_MISMATCH";
    expect(toGwenWasmError(cause, "physics_bulk_step_kinematics", poison)).toBe(cause);
    const accepts = (code: unknown): code is string =>
      typeof code === "string" && code.startsWith("PHYSICS2D:");
    const mapped = toGwenWasmError(cause, "physics_bulk_step_kinematics", poison, accepts);
    expect(mapped).toBeInstanceOf(GwenWasmError);
    expect(mapped).toMatchObject({
      code: "PHYSICS2D:BUFFER_LENGTH_MISMATCH",
      exportName: "physics_bulk_step_kinematics",
      cause,
    });
    expect(poisoned).toEqual([]);
  });

  it("a RuntimeError poisons the bridge so the next call never enters WASM", () => {
    const poisoned = new WasmBridgeImpl();
    const mock = createMockWasmEngine();
    poisoned._injectMock(mock);
    const trap = new WebAssembly.RuntimeError("unreachable");
    mock.sync_transforms_to_buffer = () => {
      throw trap;
    };

    let first: unknown;
    try {
      poisoned.syncTransformsToBuffer(8, 1);
    } catch (error: unknown) {
      first = error;
    }
    expect(first).toBeInstanceOf(GwenWasmPanicError);
    expect(first).not.toBeInstanceOf(GwenWasmError);
    expect((first as GwenWasmPanicError).code).toBe(CoreErrorCodes.WASM_PANIC);
    expect((first as GwenWasmPanicError).exportName).toBe("sync_transforms_to_buffer");
    expect((first as GwenWasmPanicError).cause).toBe(trap);

    let entered = 0;
    mock.create_entity = () => {
      entered += 1;
      return { index: 1, generation: 0, free: () => {} };
    };
    let second: unknown;
    try {
      poisoned.createEntity();
    } catch (error: unknown) {
      second = error;
    }
    expect(second).toBeInstanceOf(GwenWasmPanicError);
    expect(entered).toBe(0);

    poisoned._reset();
    poisoned._injectMock(mock);
    expect(poisoned.createEntity()).toEqual({ index: 1, generation: 0 });
  });

  it("createEntity rethrows a non-limit wasm error unchanged", () => {
    const boomBridge = new WasmBridgeImpl();
    const boomMock = createMockWasmEngine();
    boomBridge._injectMock(boomMock);
    const boom = new Error("boom");
    boomMock.create_entity = vi.fn(() => {
      throw boom;
    });

    let caught: unknown;
    try {
      boomBridge.createEntity();
    } catch (e: unknown) {
      caught = e;
    }
    expect(caught).toBe(boom);
    expect(caught).not.toBeInstanceOf(GwenError);
  });

  it("deleteEntity() delegates to mock", () => {
    bridge.deleteEntity(0, 0);
    expect(mock.delete_entity).toHaveBeenCalledWith(0, 0);
  });

  it("isAlive() delegates to mock", () => {
    bridge.isAlive(0, 0);
    expect(mock.is_alive).toHaveBeenCalledWith(0, 0);
  });

  it("registerComponent() delegates to mock", () => {
    const lanes = new Uint8Array([0]);
    const seen: Uint8Array[] = [];
    mock.register_component = (value: Uint8Array) => {
      seen.push(value);
      return 0;
    };
    const id = bridge.registerComponent(lanes);
    expect(seen).toEqual([lanes]);
    expect(id).toBe(0);
  });

  it("addComponent() delegates to mock", () => {
    const data = new Uint8Array([1, 2, 3]);
    bridge.addComponent(0, 0, 1, data);
    expect(mock.add_component).toHaveBeenCalledWith(0, 0, 1, data);
  });

  it("removeComponent() delegates to mock", () => {
    bridge.removeComponent(0, 0, 1);
    expect(mock.remove_component).toHaveBeenCalledWith(0, 0, 1);
  });

  it("hasComponent() delegates to mock", () => {
    bridge.hasComponent(0, 0, 1);
    expect(mock.has_component).toHaveBeenCalledWith(0, 0, 1);
  });

  it("getComponentRaw() delegates to mock", () => {
    bridge.getComponentRaw(0, 0, 1);
    expect(mock.get_component_raw).toHaveBeenCalledWith(0, 0, 1);
  });

  it("updateEntityArchetype() passes Uint32Array to mock", () => {
    bridge.updateEntityArchetype(0, [1, 2, 3]);
    expect(mock.update_entity_archetype).toHaveBeenCalledWith(0, new Uint32Array([1, 2, 3]));
  });

  it("queryEntities() returns packed EntityIds from mock", () => {
    (mock.query_entities as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      new Uint32Array([0, 1, 2]),
    );
    // get_entity_generation returns 0 for all → entityId = (0n << 32n) | BigInt(index)
    const result = bridge.queryEntities([0]);
    expect(result).toEqual([0n, 1n, 2n]); // generation=0 → entityId === BigInt(index)
  });

  it("queryEntitiesRaw() delegates to query_entities_to_buffer", () => {
    (mock.query_entities_to_buffer as ReturnType<typeof vi.fn>).mockReturnValueOnce(5);
    const count = bridge.queryEntitiesRaw([10, 20]);
    expect(mock.query_entities_to_buffer).toHaveBeenCalled();
    expect(count).toBe(5);

    // Verify typeIdBuffer was used (it should contain [10, 20])
    const lastCall = (mock.query_entities_to_buffer as ReturnType<typeof vi.fn>).mock.calls.at(-1);
    expect(lastCall?.[0]).toBeInstanceOf(Uint32Array);
    expect(Array.from(lastCall?.[0] as Uint32Array)).toEqual([10, 20]);
  });

  it("forEachQueryResultRaw() iterates over static buffer", () => {
    const buf = new ArrayBuffer(100_000);
    const mockMemory = { buffer: buf } as WebAssembly.Memory;
    bridge._injectMockExports({ memory: mockMemory });

    // Mock query result: 3 entities with indices [100, 200, 300]
    (mock.query_entities_to_buffer as ReturnType<typeof vi.fn>).mockReturnValueOnce(3);
    (mock.get_query_result_ptr as ReturnType<typeof vi.fn>).mockReturnValueOnce(0);

    const view = new Uint32Array(buf, 0, 3);
    view[0] = 100;
    view[1] = 200;
    view[2] = 300;

    const results: number[] = [];
    bridge.forEachQueryResultRaw([10], (idx) => {
      results.push(idx);
    });

    expect(results).toEqual([100, 200, 300]);
    expect(mock.query_entities_to_buffer).toHaveBeenCalled();
  });

  it("forEachQueryResultRaw() handles memory grow by recreating the view", () => {
    const buf1 = new ArrayBuffer(100_000);
    const buf2 = new ArrayBuffer(200_000);
    const mockMemory = { buffer: buf1 } as any;

    // Fresh bridge to avoid state from previous test
    const growBridge = new WasmBridgeImpl();
    const growMock = createMockWasmEngine();
    growBridge._injectMock(growMock);
    growBridge._injectMockExports({ memory: mockMemory });

    (growMock.query_entities_to_buffer as ReturnType<typeof vi.fn>).mockReturnValue(1);
    (growMock.get_query_result_ptr as ReturnType<typeof vi.fn>).mockReturnValue(0);

    // 1. Initial call
    new Uint32Array(buf1, 0, 1)[0] = 42;
    let result = 0;
    growBridge.forEachQueryResultRaw([10], (idx) => (result = idx));
    expect(result).toBe(42);

    // 2. Grow
    mockMemory.buffer = buf2;
    new Uint32Array(buf2, 0, 1)[0] = 99;
    growBridge.forEachQueryResultRaw([10], (idx) => (result = idx));
    expect(result).toBe(99);
  });

  it("forEachQueryResultRaw() recreates the view when the pointer or capacity changes", () => {
    const buf = new ArrayBuffer(32);
    const mockMemory = { buffer: buf } as WebAssembly.Memory;
    const viewBridge = new WasmBridgeImpl();
    const viewMock = createMockWasmEngine();
    viewBridge._injectMock(viewMock);
    viewBridge._injectMockExports({ memory: mockMemory });

    (viewMock.query_entities_to_buffer as ReturnType<typeof vi.fn>).mockReturnValue(1);
    (viewMock.get_query_result_ptr as ReturnType<typeof vi.fn>).mockReturnValue(0);
    (viewMock.get_query_result_capacity as ReturnType<typeof vi.fn>).mockReturnValue(4);

    new Uint32Array(buf, 0, 1)[0] = 7;
    let result = 0;
    viewBridge.forEachQueryResultRaw([1], (idx) => {
      result = idx;
    });
    expect(result).toBe(7);

    // Offset 20 with the old length (4) would run past this 32-byte buffer.
    (viewMock.get_query_result_ptr as ReturnType<typeof vi.fn>).mockReturnValue(20);
    (viewMock.get_query_result_capacity as ReturnType<typeof vi.fn>).mockReturnValue(2);
    new Uint32Array(buf, 20, 1)[0] = 9;
    viewBridge.forEachQueryResultRaw([1], (idx) => {
      result = idx;
    });
    expect(result).toBe(9);
  });

  it("queryReadBulk does not call query_entities when the buffer has room", () => {
    const bulkBridge = new WasmBridgeImpl();
    const bulkMock = createMockWasmEngine();
    bulkBridge._injectMock(bulkMock, 4);
    const queryEntities = vi.fn((): Uint32Array => new Uint32Array(0));
    bulkMock.query_entities = queryEntities;
    bulkMock.query_read_bulk = vi.fn(() => new Uint32Array([1, 4]));

    const result = bulkBridge.queryReadBulk([1], 1, 1);
    expect(result.entityCount).toBe(1);
    expect(queryEntities).not.toHaveBeenCalled();
  });

  it("queryReadBulk returns when the uncapped query matches the full buffer", () => {
    const bulkBridge = new WasmBridgeImpl();
    const bulkMock = createMockWasmEngine();
    bulkBridge._injectMock(bulkMock, 4);
    bulkMock.query_read_bulk = vi.fn(() => new Uint32Array([4, 4]));
    bulkMock.query_entities = vi.fn((): Uint32Array => new Uint32Array(4));

    expect(bulkBridge.queryReadBulk([1], 1, 1).entityCount).toBe(4);
    expect(bulkMock.query_entities).toHaveBeenCalledTimes(1);
  });

  it("queryReadBulk throws when the uncapped query is longer than the buffer", () => {
    const bulkBridge = new WasmBridgeImpl();
    const bulkMock = createMockWasmEngine();
    bulkBridge._injectMock(bulkMock, 4);
    bulkMock.query_read_bulk = vi.fn(() => new Uint32Array([4, 4]));
    bulkMock.query_entities = vi.fn((): Uint32Array => new Uint32Array(5));

    let caught: GwenError | null = null;
    try {
      bulkBridge.queryReadBulk([1], 1, 1);
    } catch (e: unknown) {
      if (e instanceof GwenError) caught = e;
      else throw e;
    }
    expect(caught).toBeInstanceOf(GwenError);
    expect(caught?.code).toBe(CoreErrorCodes.QUERY_CAPACITY_EXCEEDED);
  });

  it("stats() returns mock stats string", () => {
    const s = bridge.stats();
    expect(s).toBe('{"entities":0,"frame":1}');
  });

  // ── SAB methods ──────────────────────────────────────────────────────────

  it("allocSharedBuffer() delegates to mock and returns the pointer", () => {
    const ptr = bridge.allocSharedBuffer(320_000);
    expect(mock.alloc_shared_buffer).toHaveBeenCalledWith(320_000);
    expect(ptr).toBe(4096); // value returned by the mock
  });

  it("allocSharedBuffer() with 0 bytes delegates to mock", () => {
    // Use a separate bridge because allocSharedBuffer throws on ptr=0
    const zeroBridge = new WasmBridgeImpl();
    const zeroMock = createMockWasmEngine();
    (zeroMock.alloc_shared_buffer as ReturnType<typeof vi.fn>).mockReturnValue(0);
    zeroBridge._injectMock(zeroMock);
    // The bridge throws when alloc returns 0 — we just verify the call was made
    try {
      zeroBridge.allocSharedBuffer(0);
    } catch {
      // expected
    }
    expect(zeroMock.alloc_shared_buffer).toHaveBeenCalledWith(0);
  });

  it("syncTransformsToBuffer() delegates ptr and maxEntities to mock", () => {
    bridge.syncTransformsToBuffer(4096, 10_000);
    expect(mock.sync_transforms_to_buffer).toHaveBeenCalledWith(4096, 10_000);
  });

  // ── getLinearMemory() ────────────────────────────────────────────────────

  it("getLinearMemory() returns null with a mock engine (no real WASM module)", () => {
    // A fresh bridge with only _injectMock (no _injectMockExports) has null memory
    const freshBridge = new WasmBridgeImpl();
    freshBridge._injectMock(createMockWasmEngine());
    expect(freshBridge.getLinearMemory()).toBeNull();
  });
});

// ── Per-instance isolation ────────────────────────────────────────────────────

describe("WasmBridge — per-instance isolation", () => {
  it("two WasmBridgeImpl instances are fully independent", () => {
    const bridge1 = new WasmBridgeImpl();
    const bridge2 = new WasmBridgeImpl();

    bridge1._injectMock(createMockWasmEngine());

    // bridge2 was not injected — must remain inactive
    expect(bridge1.isActive()).toBe(true);
    expect(bridge2.isActive()).toBe(false);
  });

  it("_reset() resets isActive() to false", () => {
    const bridge = new WasmBridgeImpl();
    bridge._injectMock(createMockWasmEngine());
    expect(bridge.isActive()).toBe(true);
    bridge._reset();
    expect(bridge.isActive()).toBe(false);
  });
});

// ── checkMemoryGrow() tests ───────────────────────────────────────────────────

describe("WasmBridge — checkMemoryGrow()", () => {
  it("should return false on first call (initializes state)", () => {
    const bridge = new WasmBridgeImpl();
    const buf1 = new ArrayBuffer(100);
    const mockMemory = { buffer: buf1 } as WebAssembly.Memory;

    bridge._injectMockExports({ memory: mockMemory });

    expect(bridge.checkMemoryGrow()).toBe(false);
  });

  it("should return true when buffer reference changes", () => {
    const bridge = new WasmBridgeImpl();
    const buf1 = new ArrayBuffer(100);
    const buf2 = new ArrayBuffer(200);
    const mockMemory = { buffer: buf1 } as any;

    bridge._injectMockExports({ memory: mockMemory });

    bridge.checkMemoryGrow(); // initialise _lastMemoryBuffer = buf1

    // Simulate a grow
    mockMemory.buffer = buf2;
    expect(bridge.checkMemoryGrow()).toBe(true);
  });

  it("should return false if called twice without grow", () => {
    const bridge = new WasmBridgeImpl();
    const buf1 = new ArrayBuffer(100);
    const mockMemory = { buffer: buf1 } as WebAssembly.Memory;

    bridge._injectMockExports({ memory: mockMemory });

    bridge.checkMemoryGrow(); // init
    expect(bridge.checkMemoryGrow()).toBe(false); // no grow
  });

  it("should return false if bridge is inactive", () => {
    const bridge = new WasmBridgeImpl();
    expect(bridge.checkMemoryGrow()).toBe(false);
  });

  it("records the buffer at init, so the next check sees later growth", () => {
    const bridge = new WasmBridgeImpl();
    const buf1 = new ArrayBuffer(100);
    const buf2 = new ArrayBuffer(200);
    const mockMemory = { buffer: buf1 } as { buffer: ArrayBuffer };

    bridge._injectMockExports({ memory: mockMemory as unknown as WebAssembly.Memory });
    bridge._captureMemoryBaseline();

    mockMemory.buffer = buf2;
    expect(bridge.checkMemoryGrow()).toBe(true);
  });

  it("should be idempotent after a grow detection", () => {
    const bridge = new WasmBridgeImpl();
    const buf1 = new ArrayBuffer(100);
    const buf2 = new ArrayBuffer(200);
    const mockMemory = { buffer: buf1 } as any;

    bridge._injectMockExports({ memory: mockMemory });

    bridge.checkMemoryGrow(); // init

    mockMemory.buffer = buf2; // simulate grow
    expect(bridge.checkMemoryGrow()).toBe(true); // detects grow

    // State is now updated to buf2, so next call returns false
    expect(bridge.checkMemoryGrow()).toBe(false);
  });
});

// ── Dynamic _typeIdBuffer ────────────────────────────────────────────────────

describe("WasmBridge — dynamic _typeIdBuffer", () => {
  it("getTypeIdView handles more than 16 component types without throwing", () => {
    const bridge = new WasmBridgeImpl();
    const view = (bridge as any)._getTypeIdView(17);
    expect(view).toBeInstanceOf(Uint32Array);
    expect(view.length).toBe(17);
  });

  it("getTypeIdView returns a subarray view for n <= current capacity", () => {
    const bridge = new WasmBridgeImpl();
    const view8 = (bridge as any)._getTypeIdView(8);
    const view4 = (bridge as any)._getTypeIdView(4);
    expect(view8.length).toBe(8);
    expect(view4.length).toBe(4);
  });
});

describe("WasmBridge — storage inconsistent exports", () => {
  const message = "Storage inconsistent: site 1";
  let cause: Error | undefined;

  function storageCause(): Error {
    const error = new Error(message);
    (error as Error & { code: string }).code = CoreErrorCodes.STORAGE_INCONSISTENT;
    cause = error;
    return error;
  }

  function expectStorage(thrown: unknown, exportName: string): void {
    expect(thrown).toBeInstanceOf(GwenWasmError);
    expect(thrown).toMatchObject({
      code: CoreErrorCodes.STORAGE_INCONSISTENT,
      message: `[GWEN] ${message}.\nSee ${errorDocsUrl(CoreErrorCodes.STORAGE_INCONSISTENT)} (${CoreErrorCodes.STORAGE_INCONSISTENT})`,
      exportName,
    });
    if (thrown instanceof GwenWasmError) expect(thrown.cause).toBe(cause);
  }

  function throwingBridge(
    install: (mock: ReturnType<typeof createMockWasmEngine>, error: Error) => void,
  ): WasmBridgeImpl {
    const impl = new WasmBridgeImpl();
    const mock = createMockWasmEngine();
    const error = storageCause();
    install(mock, error);
    impl._injectMock(mock);
    return impl;
  }

  it("deleteEntity maps CORE:STORAGE_INCONSISTENT", () => {
    const impl = throwingBridge((mock, error) => {
      mock.delete_entity = () => {
        throw error;
      };
    });
    let thrown: unknown;
    try {
      impl.deleteEntity(1, 2);
    } catch (error: unknown) {
      thrown = error;
    }
    expectStorage(thrown, "delete_entity");
  });

  it("removeComponent maps CORE:STORAGE_INCONSISTENT", () => {
    const impl = throwingBridge((mock, error) => {
      mock.remove_component = () => {
        throw error;
      };
    });
    let thrown: unknown;
    try {
      impl.removeComponent(1, 2, 3);
    } catch (error: unknown) {
      thrown = error;
    }
    expectStorage(thrown, "remove_component");
  });

  it("hasComponent maps CORE:STORAGE_INCONSISTENT", () => {
    const impl = throwingBridge((mock, error) => {
      mock.has_component = () => {
        throw error;
      };
    });
    let thrown: unknown;
    try {
      impl.hasComponent(1, 2, 3);
    } catch (error: unknown) {
      thrown = error;
    }
    expectStorage(thrown, "has_component");
  });

  it("readComponentStaged maps CORE:STORAGE_INCONSISTENT", () => {
    const impl = throwingBridge((mock, error) => {
      mock.read_component_staged = () => {
        throw error;
      };
    });
    let thrown: unknown;
    try {
      impl.readComponentStaged(1, 2, 3);
    } catch (error: unknown) {
      thrown = error;
    }
    expectStorage(thrown, "read_component_staged");
  });

  it("isEntityDormant maps CORE:STORAGE_INCONSISTENT", () => {
    const impl = throwingBridge((mock, error) => {
      mock.is_entity_dormant = () => {
        throw error;
      };
    });
    let thrown: unknown;
    try {
      impl.isEntityDormant(1, 2);
    } catch (error: unknown) {
      thrown = error;
    }
    expectStorage(thrown, "is_entity_dormant");
  });

  it("bulkDestroy maps CORE:STORAGE_INCONSISTENT", () => {
    const impl = throwingBridge((mock, error) => {
      mock.bulk_destroy = () => {
        throw error;
      };
    });
    let thrown: unknown;
    try {
      impl.bulkDestroy(new Uint32Array([1]));
    } catch (error: unknown) {
      thrown = error;
    }
    expectStorage(thrown, "bulk_destroy");
  });
});
