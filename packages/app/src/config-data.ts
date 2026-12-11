/**
 * @file Config is data. Every key of `gwen.config.ts` but `vite` and `hooks` must be JSON,
 * because the entry inlines it for the browser. A plugin or a log provider is a declaration
 * `{ src, export?, options? }` the entry imports, never an instance.
 */

import { formatReceived, type GwenConfigIssue, type PluginDeclaration } from "@gwenjs/schema";
import { isPlainRecord } from "./merge";
import { checkPluginDeclaration } from "./plugin-declaration";

const OWNER = "@gwenjs/app";
const FIX = "declare the package and its export";

/** Reserved keys that hold data. `vite`, `hooks`, `modules` and `engine` have their own checks. */
const DATA_KEYS = ["mainScene", "globalCss", "localPluginsDir", "localModulesDir", "viewports"];

/** Path of the first value JSON cannot hold, `undefined` when `value` is JSON. */
function runtimePath(value: unknown, path: string, seen: WeakSet<object>): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string" || typeof value === "boolean") return undefined;
  if (typeof value === "number" && Number.isFinite(value)) return undefined;
  if (!Array.isArray(value) && !isPlainRecord(value)) return path;
  if (seen.has(value)) return path;
  seen.add(value);
  const keys = Array.isArray(value) ? value.map((_, index) => String(index)) : Object.keys(value);
  for (const key of keys) {
    const child: unknown = Array.isArray(value) ? value[Number(key)] : value[key];
    if (Array.isArray(value) && child === undefined) return `${path}.${key}`;
    const found = runtimePath(child, `${path}.${key}`, seen);
    if (found !== undefined) return found;
  }
  seen.delete(value);
  return undefined;
}

function issue(path: string, expected: string, value: unknown): GwenConfigIssue {
  return { path, expected, received: formatReceived(value), owner: OWNER };
}

function pushDeclarationList(
  list: unknown,
  path: string,
  noun: string,
  issues: GwenConfigIssue[],
): void {
  if (list === undefined) return;
  if (!Array.isArray(list)) {
    issues.push(issue(path, `an array of ${noun} declarations`, list));
    return;
  }
  for (let index = 0; index < list.length; index += 1) {
    const entry: unknown = list[index];
    if (runtimePath(entry, "", new WeakSet()) === undefined) continue;
    issues.push(
      issue(
        `${path}.${index}`,
        `a ${noun} declaration { src, export?, options? }: ${FIX}, not an instance or a function`,
        entry,
      ),
    );
  }
}

/** Issues for a runtime value in a key the browser reads. `screen.sizeProvider` names its replacement. */
export function configDataIssues(config: Record<string, unknown>): GwenConfigIssue[] {
  const issues: GwenConfigIssue[] = [];
  pushDeclarationList(config.plugins, "plugins", "plugin", issues);
  const logger = config.logger;
  if (isPlainRecord(logger)) {
    pushDeclarationList(logger.providers, "logger.providers", "log provider", issues);
    const level = runtimePath(logger.minLevel, "logger.minLevel", new WeakSet());
    if (level !== undefined)
      issues.push(issue(level, `JSON data (${FIX} for a plugin)`, logger.minLevel));
  }
  const screen = config.screen;
  if (isPlainRecord(screen) && screen.sizeProvider !== undefined) {
    issues.push(
      issue(
        "screen.sizeProvider",
        'nothing: a run-time value is not config. Provide the "screenSizeProvider" service from a runtime plugin',
        screen.sizeProvider,
      ),
    );
  }
  for (const key of DATA_KEYS) {
    const found = runtimePath(config[key], key, new WeakSet());
    if (found === undefined) continue;
    issues.push(
      issue(found, `JSON data: a run-time value is not config, ${FIX} for a plugin`, config[key]),
    );
  }
  return issues;
}

/**
 * Checks each `plugins` and `logger.providers` entry as `kit.addPlugin` checks a declaration.
 *
 * @throws {GwenError} `APP:PLUGIN_NOT_DECLARATIVE` for the first malformed entry.
 */
export function checkConfigDeclarations(config: Record<string, unknown>): void {
  const logger = config.logger;
  const lists: [string, unknown][] = [
    ["plugins", config.plugins],
    ["logger.providers", isPlainRecord(logger) ? logger.providers : undefined],
  ];
  for (const [path, list] of lists) {
    if (!Array.isArray(list)) continue;
    list.forEach((entry: PluginDeclaration | unknown, index: number) => {
      checkPluginDeclaration(
        entry,
        "gwen.config",
        `"${path}.${index}" is not a plugin declaration { src, export?, options? }.`,
      );
    });
  }
}
