/**
 * Run `body` while `console.error` records its arguments instead of printing them.
 * A logger built with `createLogger(tag)` and no provider writes there. Restores `console.error`
 * even when `body` throws.
 *
 * @returns What `body` returned, and one array of arguments per `console.error` call.
 */
export function recordConsoleErrors<T>(body: () => T): { result: T; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    calls.push(args);
  };
  try {
    return { result: body(), calls };
  } finally {
    console.error = original;
  }
}
