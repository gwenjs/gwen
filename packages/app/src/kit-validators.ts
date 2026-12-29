import { GwenError } from "@gwenjs/schema";
import { KitErrorCodes } from "@gwenjs/kit";
import type { GwenSourceTransform } from "@gwenjs/kit/module";

const HINT_DUPLICATE = "Register each source transform name once. Remove the second registration.";
const CURE_VITE_PLUGIN =
  "Call it once for each plugin, or use kit.extendViteConfig(() => ({ plugins: [...] })).";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function quotedTransformName(value: unknown): string {
  if (!isRecord(value)) return "";
  const name = value["name"];
  return typeof name === "string" ? name : "";
}

function isNameSegment(segment: string): boolean {
  if (segment.length === 0) return false;
  const first = segment.charCodeAt(0);
  if (first < 97 || first > 122) return false;
  for (let index = 1; index < segment.length; index += 1) {
    const code = segment.charCodeAt(index);
    const lower = code >= 97 && code <= 122;
    const digit = code >= 48 && code <= 57;
    const dash = code === 45;
    if (!lower && !digit && !dash) return false;
  }
  return true;
}

export function isTransformName(name: string): boolean {
  const colon = name.indexOf(":");
  if (colon <= 0 || colon !== name.lastIndexOf(":") || colon === name.length - 1) return false;
  return isNameSegment(name.slice(0, colon)) && isNameSegment(name.slice(colon + 1));
}

export function registeredOwner(
  transforms: readonly GwenSourceTransform[],
  owners: readonly string[],
  name: string,
): string | undefined {
  for (let index = 0; index < transforms.length; index += 1) {
    const existing = transforms[index];
    if (existing === undefined || existing.name !== name) continue;
    return owners[index];
  }
  return undefined;
}

function receivedPlugin(value: unknown): string {
  if (Array.isArray(value)) return "a list";
  if (value === null || value === undefined || typeof value === "boolean") return String(value);
  if (!isRecord(value)) return `a ${typeof value}`;
  return typeof value["then"] === "function" ? "a promise" : "an object with no name";
}

/** Throws `KIT:VITE_PLUGIN_INVALID` unless `value` is an object with a non-empty string `name`. */
export function checkVitePlugin(value: unknown): void {
  const name = isRecord(value) ? value["name"] : undefined;
  if (typeof name === "string" && name !== "") return;
  // The cure is in the message too: the setup error of a module keeps its first line only.
  throw new GwenError(
    KitErrorCodes.VITE_PLUGIN_INVALID,
    `kit.addVitePlugin() takes one Vite plugin, an object with a name. It received ${receivedPlugin(value)}. ${CURE_VITE_PLUGIN}`,
    { composable: "kit.addVitePlugin", hint: __GWEN_DEV__ ? CURE_VITE_PLUGIN : undefined },
  );
}

export function sourceTransformInvalid(name: string, reason: string, hint: string): GwenError {
  return new GwenError(
    KitErrorCodes.SOURCE_TRANSFORM_INVALID,
    `Source transform "${name}" is invalid: ${reason}.`,
    { composable: "kit.addSourceTransform", hint: __GWEN_DEV__ ? hint : undefined },
  );
}

export function sourceTransformDuplicate(name: string, firstModule: string): GwenError {
  return new GwenError(
    KitErrorCodes.SOURCE_TRANSFORM_DUPLICATE,
    `Source transform "${name}" is already registered by module "${firstModule}".`,
    { composable: "kit.addSourceTransform", hint: __GWEN_DEV__ ? HINT_DUPLICATE : undefined },
  );
}
