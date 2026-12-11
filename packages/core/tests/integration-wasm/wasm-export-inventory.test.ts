import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

const THROWS = "throw takeObject(";
const GLUE_RUNTIME = new Set(["Engine", "JsEntityId", "default", "initSync"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function throws(fn: Function): boolean {
  return Function.prototype.toString.call(fn).includes(THROWS);
}

/** The constructor text of a class source, or "" when the class has none. */
function constructorSource(source: string): string {
  const head = /(?<![\w.])constructor\s*\([^)]*\)\s*\{/.exec(source);
  if (head === null) return "";
  let depth = 0;
  for (let index = head.index + head[0].length - 1; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(head.index, index + 1);
  }
  return "";
}

/** Members of a glue class whose body holds `throw takeObject(`, named as the dts names them. */
function throwingMembers(cls: Function, owner: string): string[] {
  const out: string[] = [];
  if (constructorSource(Function.prototype.toString.call(cls)).includes(THROWS)) {
    out.push(`${owner}.constructor`);
  }
  const proto: unknown = cls.prototype;
  if (!isRecord(proto)) return out;
  for (const name of Object.getOwnPropertyNames(proto)) {
    if (name === "constructor") continue;
    const desc = Object.getOwnPropertyDescriptor(proto, name);
    const fn: unknown = desc?.get ?? desc?.value;
    if (typeof fn === "function" && throws(fn)) out.push(`${owner}.${name}`);
  }
  return out;
}

describe("WASM export inventory", () => {
  it("the light glue members that throw equal the light lock fallible list", async () => {
    const jsPath = fileURLToPath(new URL("../../wasm/light/gwen_core.js", import.meta.url));
    const lockPath = fileURLToPath(
      new URL("../../../../scripts/wasm-interface/light.lock.json", import.meta.url),
    );
    const lock: unknown = JSON.parse(readFileSync(lockPath, "utf8"));
    const fallible = isRecord(lock) ? lock.fallible : undefined;
    if (!isStringList(fallible)) throw new TypeError("light.lock.json has no fallible list");

    const glue: unknown = await import(pathToFileURL(jsPath).href);
    if (!isRecord(glue)) throw new TypeError("the light glue is not a module");
    const { Engine, JsEntityId } = glue;
    if (typeof Engine !== "function" || typeof JsEntityId !== "function") {
      throw new TypeError("the light glue has no Engine or JsEntityId");
    }

    const throwing = [
      ...throwingMembers(Engine, "Engine"),
      ...throwingMembers(JsEntityId, "JsEntityId"),
      ...Object.keys(glue).filter((name) => {
        const member = glue[name];
        return !GLUE_RUNTIME.has(name) && typeof member === "function" && throws(member);
      }),
    ].sort();

    expect(throwing).toEqual([...fallible].sort());
  });
});
