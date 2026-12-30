/** The gates, the forced order of two callers and the deadline of the tests of `scan-stop.test.ts`. */

import type { Plugin, Rolldown } from "vite";

/** A promise and the function that resolves it. */
export function gate(): { readonly opened: Promise<void>; open(): void } {
  let open = (): void => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open: () => open() };
}

/** Who asks for an import: the bundler, or the check of `gwen:features`. */
export type Caller = "bundler" | "check";

/**
 * Forces which caller asks first for one import, and records the order.
 * `"check"`: the call of the bundler passes only once the check asked.
 * `"bundler"`: the check asks once the call of the bundler arrived, and the bundler is answered only
 * once the check asked: its build cannot end before.
 */
export function forcedOrder(first: Caller) {
  const order: Caller[] = [];
  const arrived = gate();
  const asked = gate();
  return {
    order,
    /** Before the `context.resolve` of the check. */
    hold: (): Promise<void> => (first === "bundler" ? arrived.opened : Promise.resolve()),
    /** In `resolveId`, for a call of the check. */
    check(): void {
      order.push("check");
      asked.open();
    },
    /** In `resolveId`, for a call of the bundler: it is answered once this resolves. */
    async bundler(): Promise<void> {
      if (first === "check") await asked.opened;
      order.push("bundler");
      arrived.open();
      await asked.opened;
    },
    /** Lets both callers go. */
    open(): void {
      arrived.open();
      asked.open();
    },
  };
}

/**
 * `gwen:features` with a mark on each import its `moduleParsed` and `transform` ask for:
 * `custom: { check: true }`, which `resolveId` of another plugin reads. The bundler has no mark.
 */
export function markedCheck(
  plugin: Plugin,
  held: string,
  order: ReturnType<typeof forcedOrder>,
): Plugin {
  const { moduleParsed, transform } = plugin;
  if (typeof moduleParsed !== "function" || typeof transform !== "object" || transform === null) {
    throw new Error("the hooks of gwen:features changed");
  }
  const marked = new WeakSet<Rolldown.PluginContext>();
  const mark = (context: Rolldown.PluginContext): void => {
    if (marked.has(context)) return;
    marked.add(context);
    const resolve = context.resolve.bind(context);
    context.resolve = async (source, importer, options) => {
      if (source === held) await order.hold();
      return resolve(source, importer, { ...options, custom: { ...options?.custom, check: true } });
    };
  };
  const { handler } = transform;
  return {
    ...plugin,
    moduleParsed(info) {
      mark(this);
      return moduleParsed.call(this, info);
    },
    transform: {
      ...transform,
      handler(code, id, options) {
        mark(this);
        return handler.call(this, code, id, options);
      },
    },
  };
}

/** One deadline for a whole test: every wait of the test takes it. */
export interface Deadline {
  /** `promise`, or a failure that says `name` once the deadline passed. */
  wait<T>(name: string, promise: Promise<T>): Promise<T>;
  end(): void;
}

export function deadline(ms: number): Deadline {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const passed = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return {
    wait: (name, promise) =>
      Promise.race([
        promise,
        passed.then((): never => {
          throw new Error(`${name}: the wait did not end before the deadline of ${ms} ms`);
        }),
      ]),
    end: () => clearTimeout(timer),
  };
}
