/**
 * @file cleanup-context unit tests
 *
 * Verifies:
 * - onCleanup() throws when called outside any cleanup context
 * - onCleanupIfActive() silently no-ops outside context (safe for dual-context composables)
 * - withCleanup() establishes a context and returns [result, dispose]
 * - dispose fires registered callbacks in LIFO order
 * - dispose runs every callback when one throws, rethrows the first error (including undefined), logs the others
 * - dispose cleans up context even when fn throws
 * - nested withCleanup() isolates inner and outer contexts
 * - onCleanup() registers in the innermost context
 */

import { describe, it, expect, vi } from "vitest";
import { onCleanup, onCleanupIfActive, withCleanup } from "../../src/cleanup-context";
import { recordConsoleErrors } from "../support/record-console-errors";

const LOG_MESSAGE = "cleanup threw during withCleanup dispose";

/**
 * What `fn` returns, or what it throws.
 * `threw` is set in the catch, so a throw of `undefined` is not a normal return.
 */
function attempt(fn: () => unknown): { value: unknown; threw: boolean } {
  try {
    return { value: fn(), threw: false };
  } catch (error) {
    return { value: error, threw: true };
  }
}

/**
 * A context with the cleanups `a`, `b`, `c` (run in the order `c`, `b`, `a`).
 * A name present in `fail` is thrown, including `undefined`.
 */
function disposerOf(order: string[], fail: Record<string, unknown>): () => void {
  const [, dispose] = withCleanup(() => {
    for (const step of ["a", "b", "c"]) {
      onCleanup(() => {
        order.push(step);
        if (Object.hasOwn(fail, step)) throw fail[step];
      });
    }
    return null;
  });
  return dispose;
}

// ── onCleanup() outside context — strict variant ─────────────────────────────

describe("onCleanup() outside context", () => {
  it("throws when no cleanup context is active", () => {
    expect(() => onCleanup(() => {})).toThrow(
      /^\[onCleanup\(\)\] Called outside defineActor\(\) or plugin setup\(\) or withCleanup\(\)\.[\s\S]*\(CORE:OUTSIDE_CLEANUP_CONTEXT\)$/,
    );
  });

  it("does not invoke the callback when it throws", () => {
    const callback = vi.fn();
    expect(() => onCleanup(callback)).toThrow();
    expect(callback).not.toHaveBeenCalled();
  });
});

// ── onCleanupIfActive() outside context — lenient variant ────────────────────

describe("onCleanupIfActive() outside context", () => {
  it("silently no-ops when called with no active context", () => {
    expect(() => {
      onCleanupIfActive(() => {
        throw new Error("This should not run");
      });
    }).not.toThrow();
  });

  it("does not invoke the callback when no context is active", () => {
    const callback = vi.fn();
    expect(() => onCleanupIfActive(callback)).not.toThrow();
    expect(callback).not.toHaveBeenCalled();
  });
});

// ── withCleanup() ────────────────────────────────────────────────────────────

describe("withCleanup()", () => {
  it("returns the function result as first element", () => {
    const [result, _dispose] = withCleanup(() => {
      return { id: 42, name: "test" };
    });
    expect(result).toEqual({ id: 42, name: "test" });
  });

  it("returns a dispose function as second element", () => {
    const [_result, dispose] = withCleanup(() => "value");
    expect(typeof dispose).toBe("function");
  });

  it("dispose fires registered cleanup callbacks", () => {
    const callback = vi.fn();
    const [_result, dispose] = withCleanup(() => {
      onCleanup(callback);
      return null;
    });
    expect(callback).not.toHaveBeenCalled();
    dispose();
    expect(callback).toHaveBeenCalledOnce();
  });

  it("dispose fires callbacks in LIFO order", () => {
    const order: number[] = [];
    const [_result, dispose] = withCleanup(() => {
      onCleanup(() => order.push(1));
      onCleanup(() => order.push(2));
      onCleanup(() => order.push(3));
      return null;
    });
    dispose();
    expect(order).toEqual([3, 2, 1]);
  });

  it("cleans up context even when fn throws", () => {
    let caughtError = false;
    let dispose: (() => void) | null = null;
    try {
      const result = withCleanup(() => {
        throw new Error("fn threw");
      });
      dispose = result[1];
    } catch {
      caughtError = true;
    }
    expect(caughtError).toBe(true);
    expect(dispose).toBeNull();
  });

  it("does not fire dispose callbacks if fn throws (context cleaned up)", () => {
    const callback = vi.fn();
    let dispose: (() => void) | null = null;
    let caughtError = false;
    try {
      const result = withCleanup(() => {
        onCleanup(callback);
        throw new Error("fn threw");
      });
      dispose = result[1];
    } catch {
      caughtError = true;
    }
    expect(caughtError).toBe(true);
    expect(dispose).toBeNull();
    expect(callback).not.toHaveBeenCalled();
  });
});

// ── nested withCleanup() ─────────────────────────────────────────────────────

describe("nested withCleanup()", () => {
  it("inner cleanup does not fire outer callbacks", () => {
    const outerCallback = vi.fn();
    const [_result, outerDispose] = withCleanup(() => {
      onCleanup(outerCallback);

      const [_innerResult, innerDispose] = withCleanup(() => {
        const innerCallback = vi.fn();
        onCleanup(innerCallback);
        return "inner";
      });

      innerDispose();
      return "outer";
    });

    expect(outerCallback).not.toHaveBeenCalled();
    outerDispose();
    expect(outerCallback).toHaveBeenCalledOnce();
  });

  it("outer cleanup does not fire inner callbacks", () => {
    const innerCallback = vi.fn();
    const outerCallback = vi.fn();

    const [_result, outerDispose] = withCleanup(() => {
      onCleanup(outerCallback);

      const [_innerResult, _innerDispose] = withCleanup(() => {
        onCleanup(innerCallback);
        return "inner";
      });

      return "outer";
    });

    outerDispose();
    expect(outerCallback).toHaveBeenCalledOnce();
    expect(innerCallback).not.toHaveBeenCalled();
  });

  it("onCleanup() registers in the innermost context", () => {
    const order: string[] = [];

    const [_result, outerDispose] = withCleanup(() => {
      onCleanup(() => order.push("outer"));

      const [_innerResult, innerDispose] = withCleanup(() => {
        onCleanup(() => order.push("inner"));
        return null;
      });

      innerDispose();
      return null;
    });

    expect(order).toEqual(["inner"]);
    outerDispose();
    expect(order).toEqual(["inner", "outer"]);
  });
});

// ── withCleanup() dispose when a cleanup throws ──────────────────────────────

describe("withCleanup() dispose when a cleanup throws", () => {
  const boomA = new Error("boom a");
  const boomB = new Error("boom b");
  const boomC = new Error("boom c");

  it("runs every cleanup in LIFO order when the middle one throws, and rethrows its error", () => {
    const order: string[] = [];
    const dispose = disposerOf(order, { b: boomB });
    const { result, calls } = recordConsoleErrors(() => attempt(dispose));
    expect(order).toEqual(["c", "b", "a"]);
    expect(result.threw).toBe(true);
    expect(result.value).toBe(boomB);
    expect(calls).toEqual([]);
  });

  it("rethrows the first error in execution order and logs each later one", () => {
    const order: string[] = [];
    const dispose = disposerOf(order, { a: boomA, b: boomB, c: boomC });
    const { result, calls } = recordConsoleErrors(() => attempt(dispose));
    expect(order).toEqual(["c", "b", "a"]);
    expect(result.threw).toBe(true);
    expect(result.value).toBe(boomC);
    expect(calls).toEqual([
      ["[withCleanup]", LOG_MESSAGE, { error: String(boomB) }],
      ["[withCleanup]", LOG_MESSAGE, { error: String(boomA) }],
    ]);
  });

  it("rethrows a thrown undefined and logs each later error", () => {
    const order: string[] = [];
    const dispose = disposerOf(order, { c: undefined, a: boomA });
    const { result, calls } = recordConsoleErrors(() => attempt(dispose));
    expect(order).toEqual(["c", "b", "a"]);
    expect(result.threw).toBe(true);
    expect(result.value).toBeUndefined();
    expect(calls).toEqual([["[withCleanup]", LOG_MESSAGE, { error: String(boomA) }]]);
  });
});
