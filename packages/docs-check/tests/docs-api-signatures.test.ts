import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  findLooseGenericDefaults,
  normalizeSignature,
  overloadHeaders,
} from "../src/api-signatures.js";
import { extractFences } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const EN_PAGE = "docs/api/core.md";
const FR_PAGE = "docs/fr/api/core.md";
const SOURCE = "packages/core/src/actor/runtime/define-actor.ts";

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** Lines of the `defineActor` section, from its heading to the next heading. */
function defineActorSection(file: string): string[] {
  const lines = read(file).split(/\r?\n/);
  const start = lines.findIndex((line) => /^#{3,4} defineActor\(/.test(line));
  expect(start, `${file}: defineActor heading`).toBeGreaterThanOrEqual(0);
  let inFence = false;
  const section: string[] = [lines[start] ?? ""];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (/^\s*(`{3,}|~{3,})/.test(line)) inFence = !inFence;
    if (!inFence && /^#{1,6} /.test(line)) break;
    section.push(line);
  }
  return section;
}

/** Code of the first fence that follows the `**Signature:**` marker. */
function signatureFence(file: string): string {
  const section = defineActorSection(file).join("\n");
  const fences = extractFences(section, file);
  const first = fences[0];
  expect(first, `${file}: signature fence`).toBeDefined();
  return first?.code ?? "";
}

function parameterNames(file: string): string[] {
  const section = defineActorSection(file);
  const start = section.findIndex((line) => /^\*\*Param[^*]*\*\*/.test(line));
  expect(start, `${file}: parameters marker`).toBeGreaterThanOrEqual(0);
  const names: string[] = [];
  for (let index = start + 1; index < section.length; index += 1) {
    const line = section[index] ?? "";
    if (line.trim() === "" && names.length > 0) break;
    if (!line.startsWith("|")) continue;
    const cell = line.split("|")[1] ?? "";
    const name = cell.trim().replace(/`/g, "");
    if (name === "" || /^-+$/.test(name) || /^(Param|Paramètre)$/.test(name)) continue;
    names.push(name);
  }
  return names;
}

function returnsLine(file: string): string {
  const line = defineActorSection(file).find((entry) =>
    /^\*\*(Returns|Retourne)[^*]*\*\*/.test(entry),
  );
  expect(line, `${file}: returns line`).toBeDefined();
  return line ?? "";
}

/** A source overload header without its name and without the `options` parameter. */
function withoutOptions(header: string): string {
  return header
    .replace(/^function defineActor/, "")
    .replace(/, options\?: DefineActorOptions<[^()]*>(?=\))/, "");
}

/** The source overloads as the page types them: no `options` parameter, no function name. */
function expectedHeaders(): string {
  return overloadHeaders(read(SOURCE), "defineActor").map(withoutOptions).join(" ");
}

/** The call signatures inside the `DefineActorSignature` interface of the signature fence. */
function fenceSignatures(file: string): string {
  const code = signatureFence(file);
  const start = code.indexOf("interface DefineActorSignature {");
  const open = start === -1 ? -1 : code.indexOf("{", start);
  const close = code.indexOf("\n}", open);
  return open === -1 || close === -1 ? "" : normalizeSignature(code.slice(open + 1, close));
}

function apiPages(): string[] {
  const pages: string[] = [];
  for (const dir of ["docs/api", "docs/fr/api"]) {
    const walk = (current: string): void => {
      for (const entry of readdirSync(path.join(repoRoot, current), { withFileTypes: true })) {
        const next = `${current}/${entry.name}`;
        if (entry.isDirectory()) walk(next);
        else if (entry.name.endsWith(".md")) pages.push(next);
      }
    };
    walk(dir);
  }
  return pages;
}

describe("defineActor API reference", () => {
  it("en defineActor signature equals the source overloads", () => {
    expect(fenceSignatures(EN_PAGE)).toBe(expectedHeaders());
  });

  it("fr defineActor signature equals the source overloads", () => {
    expect(fenceSignatures(FR_PAGE)).toBe(expectedHeaders());
  });

  it("en defineActor parameters list name prefab factory options", () => {
    expect(parameterNames(EN_PAGE)).toEqual(["name", "prefab", "factory", "options"]);
  });

  it("en defineActor returns ActorDefinition", () => {
    expect(returnsLine(EN_PAGE)).toContain("`ActorDefinition<Props, PublicAPI>`");
    expect(defineActorSection(EN_PAGE).join("\n")).not.toMatch(/\bActorDef\b/);
  });

  it("fr defineActor parameters list name prefab factory options", () => {
    expect(parameterNames(FR_PAGE)).toEqual(["name", "prefab", "factory", "options"]);
  });

  it("fr defineActor returns ActorDefinition", () => {
    expect(returnsLine(FR_PAGE)).toContain("`ActorDefinition<Props, PublicAPI>`");
    expect(defineActorSection(FR_PAGE).join("\n")).not.toMatch(/\bActorDef\b/);
  });
});

describe("loose generic default detector", () => {
  const fence = (language: string, code: string): string => `\`\`\`${language}\n${code}\n\`\`\`\n`;

  it("the detector flags every loose default form with file and line", () => {
    const markdown = [
      "intro",
      fence("ts", "function defineA<Props = void>(prefab: P): R"),
      fence("typescript", "function useB<\n  Props = void\n>(def: D): R"),
      fence("ts check", "function defineC<T extends Foo<X> = unknown>(def: D): R"),
      fence("ts run", "export function useD<T = void>(): R"),
      fence("ts", "declare function defineE<T = unknown>(): R"),
      fence("ts", "const useF = <T = void>(def: D): R => def"),
    ].join("\n");
    expect(findLooseGenericDefaults(markdown, "page.md")).toEqual([
      "page.md:2",
      "page.md:6",
      "page.md:12",
      "page.md:16",
      "page.md:20",
      "page.md:24",
    ]);
  });

  it("the detector ignores Record unknown, extends unknown and other functions", () => {
    const markdown = [
      fence("ts", "function defineA<T extends Record<string, unknown>>(def: T): R"),
      fence("ts", "function useB<T extends unknown>(def: T): R"),
      fence("ts", "function helper<T = void>(def: T): R"),
      fence("ts", "function defineC<Options extends object = Record<string, unknown>>(): R"),
      fence("text", "function defineD<T = void>(): R"),
    ].join("\n");
    expect(findLooseGenericDefaults(markdown, "page.md")).toEqual([]);
  });

  it("no api page gives a define or use function a void or unknown generic default", () => {
    const pages = apiPages();
    expect(pages).toContain(EN_PAGE);
    expect(pages).toContain(FR_PAGE);
    const found = pages.flatMap((file) => findLooseGenericDefaults(read(file), file));
    expect(found).toEqual([]);
  });
});
