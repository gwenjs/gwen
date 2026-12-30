/**
 * Counts the real calls of `parseSync`, by the plugin whose hook runs: a load hook adds one line at
 * the top of it that tells the call, then the parser does its work. A test imports this file before
 * any file that loads the parser.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe } from "node:diagnostics_channel";
import { registerHooks } from "node:module";
import type { Plugin } from "vite";

interface Loaded {
  readonly format?: string | null;
  readonly source?: unknown;
  readonly shortCircuit?: boolean;
}

declare module "module" {
  namespace Module {
    /** Node 22.15: `@types/node` 20 does not declare it. */
    function registerHooks(hooks: {
      load(url: string, context: object, next: (url: string, context: object) => Loaded): Loaded;
    }): void;
  }
}

/** One call of `parseSync`. `plugin` is `""` outside the hooks `counted` wraps. */
export interface Parse {
  readonly plugin: string;
  readonly file: string;
  readonly text: string;
}

const CHANNEL = "gwen-test:parse";
const SIGNATURE = "export function parseSync(filename, sourceText, options) {";
const TELL = `process.getBuiltinModule("node:diagnostics_channel").channel("${CHANNEL}").publish({ file: filename, text: sourceText });`;

const owner = new AsyncLocalStorage<string>();
const parses: Parse[] = [];

subscribe(CHANNEL, (message) => {
  if (typeof message !== "object" || message === null) return;
  if (!("file" in message) || !("text" in message)) return;
  const plugin = owner.getStore() ?? "";
  parses.push({ plugin, file: String(message.file), text: String(message.text) });
});

registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    if (!url.endsWith("/oxc-parser/src-js/index.js")) return loaded;
    const source = String(loaded.source);
    if (!source.includes(SIGNATURE)) throw new Error("oxc-parser changed: no parseSync to count");
    return { ...loaded, source: source.replace(SIGNATURE, `${SIGNATURE} ${TELL}`) };
  },
});

/** The plugin, with the parses of its `transform` and `moduleParsed` hooks counted as its own. */
export function counted(plugin: Plugin): Plugin {
  const { transform, moduleParsed, name } = plugin;
  const wrapped: Plugin = { ...plugin };
  if (typeof transform === "function") {
    wrapped.transform = function (code, id, options) {
      return owner.run(name, () => transform.call(this, code, id, options));
    };
  } else if (transform !== undefined) {
    const { handler } = transform;
    wrapped.transform = {
      ...transform,
      handler(code, id, options) {
        return owner.run(name, () => handler.call(this, code, id, options));
      },
    };
  }
  if (typeof moduleParsed === "function") {
    wrapped.moduleParsed = function (info) {
      return owner.run(name, () => moduleParsed.call(this, info));
    };
  }
  return wrapped;
}

/** Forgets the parses counted so far. */
export function forgetParses(): void {
  parses.length = 0;
}

/** The parses of one plugin whose text holds `marker`. */
export function parsesOf(plugin: string, marker: string): Parse[] {
  return parses.filter((each) => each.plugin === plugin && each.text.includes(marker));
}

/** By text, how many times `plugin` parsed it. */
export function parseCounts(plugin: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const each of parses) {
    if (each.plugin !== plugin) continue;
    counts.set(each.text, (counts.get(each.text) ?? 0) + 1);
  }
  return counts;
}
