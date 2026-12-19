import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { runSnippet } from "../src/run.js";
import { checkFence, checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const ENGINE_PAGES = [
  "docs/essentials/engine.md",
  "docs/essentials/hooks.md",
  "docs/essentials/scenes.md",
  "docs/essentials/scene-navigation.md",
  "docs/essentials/time-and-pause.md",
  "docs/essentials/zones.md",
  "docs/advanced/hooks.md",
  "docs/advanced/error-bus.md",
  "docs/advanced/debug-mode.md",
  "docs/advanced/async-context.md",
  "docs/advanced/build-flags.md",
  "docs/fr/essentials/time-and-pause.md",
  "docs/fr/advanced/build-flags.md",
];

function pageFences(file: string): Fence[] {
  return extractFences(readFileSync(path.join(repoRoot, file), "utf8"), file);
}

function markedRun(file: string, marker: string): Fence | undefined {
  return pageFences(file).find((fence) => fence.tag === "run" && fence.code.includes(marker));
}

/** Right-hand side of `assert.equal(left, value)` inside a run fence. */
function asserted(file: string, left: string): string | undefined {
  const needle = `assert.equal(${left}, `;
  const fence = markedRun(file, needle);
  if (!fence) return undefined;
  const rest = fence.code.slice(fence.code.indexOf(needle) + needle.length);
  const end = rest.indexOf(")");
  if (end < 0) return undefined;
  return rest.slice(0, end).trim();
}

async function runMarked(file: string, marker: string): Promise<void> {
  const fence = markedRun(file, marker);
  if (!fence) return;
  expect(checkFence(fence)).toBeNull();
  await runSnippet(fence.code, fence.file, fence.line);
}

describe("engine page run fences", () => {
  it("tagged engine fences type-check", () => {
    const tagged = ENGINE_PAGES.flatMap((file) =>
      pageFences(file).filter((fence) => fence.tag === "check" || fence.tag === "run"),
    );
    expect(tagged.length).toBeGreaterThan(0);
    expect(checkFences(tagged)).toEqual([]);
  });

  it("a fresh engine reports frameCount 0 and one advance reports deltaTime 1/60", async () => {
    const file = "docs/essentials/engine.md";
    await runMarked(file, "assert.equal(stepped, 1 / 60)");
    expect(asserted(file, "before")).toBe("0");
    expect(asserted(file, "stepped")).toBe("1 / 60");
    expect(asserted(file, "after")).toBe("1");
  });

  it("timeScale 0 keeps deltaTime at 0 and state idle", async () => {
    const file = "docs/essentials/engine.md";
    await runMarked(file, "assert.equal(frozen, 0)");
    expect(asserted(file, "frozen")).toBe("0");
    expect(asserted(file, "engine.state")).toBe('"idle"');
  });

  it("timeScale 0 on a started engine keeps the state running and deltaTime 0", async () => {
    const file = "docs/essentials/engine.md";
    const fence = markedRun(file, "await engine.startExternal()");
    expect(fence).toBeDefined();
    if (!fence) return;
    expect(checkFence(fence)).toBeNull();
    await runSnippet(fence.code, fence.file, fence.line);
    expect(asserted(file, "scaled")).toBe("0");
    expect(asserted(file, "startedState")).toBe('"running"');
  });

  it("destroyEntity emits entity:destroy with that id", async () => {
    const file = "docs/essentials/hooks.md";
    await runMarked(file, "assert.equal(seen, id)");
    expect(asserted(file, "seen")).toBe("id");
  });

  it("one advance runs tick, before-update, update, after-update, render, afterTick", async () => {
    const file = "docs/advanced/hooks.md";
    const marker =
      'assert.equal(order.join(","), "tick,before-update,update,after-update,render,afterTick")';
    await runMarked(file, marker);
    expect(asserted(file, 'order.join(",")')).toBe(
      '"tick,before-update,update,after-update,render,afterTick"',
    );
  });

  it("getStats omits phaseMs when debug is off", async () => {
    const file = "docs/advanced/debug-mode.md";
    await runMarked(file, "assert.equal(hasPhases, false)");
    expect(asserted(file, "hasPhases")).toBe("false");
  });

  it("reenable of an unknown id is false and the state stays idle", async () => {
    const file = "docs/advanced/error-bus.md";
    await runMarked(file, 'assert.equal(engine.reenable("missing"), false)');
    expect(asserted(file, 'engine.reenable("missing")')).toBe("false");
    expect(asserted(file, "engine.state")).toBe('"idle"');
  });

  it("the engine page states both limits with their codes and the sizing formula", () => {
    const text = readFileSync(path.join(repoRoot, "docs/essentials/engine.md"), "utf8");
    const start = text.search(/^## Limits$/m);
    expect(start).toBeGreaterThanOrEqual(0);
    const end = text.indexOf("\n## API Summary", start);
    expect(end).toBeGreaterThan(start);
    const section = text.slice(start, end);
    for (const needle of [
      "128",
      "CORE:COMPONENT_TYPE_LIMIT_REACHED",
      "2_000_000",
      "getCapacity",
      "CORE:ENTITY_LIMIT_REACHED",
      "1024",
      "+ 8192",
    ]) {
      expect(section).toContain(needle);
    }
  });

  it.each(["docs/essentials/engine.md", "docs/fr/essentials/engine.md"])(
    "%s teaches renderers the transform:2d reader, not the raw history helper",
    (file) => {
      const text = readFileSync(path.join(repoRoot, file), "utf8");
      expect(text).toContain("engine.inject('transform:2d')");
      expect(text).not.toContain("readInterpolatedTransform2D");
    },
  );

  it.each([
    ["docs/essentials/engine.md", "### Interpolation", "### 3D transforms"],
    ["docs/fr/essentials/engine.md", "### Interpolation", "### Transformations 3D"],
  ])("%s documents has on the 2D transform reader", (file, heading, nextHeading) => {
    const text = readFileSync(path.join(repoRoot, file), "utf8");
    const start = text.indexOf(`\n${heading}\n`);
    expect([file, start >= 0]).toEqual([file, true]);
    const end = text.indexOf(`\n${nextHeading}\n`, start);
    expect([file, end > start]).toEqual([file, true]);
    expect(text.slice(start, end)).toContain("has(");
  });

  it.each([
    ["docs/essentials/engine.md", "### 3D transforms", "## Headless / server"],
    ["docs/fr/essentials/engine.md", "### Transformations 3D", "## Sans affichage / serveur"],
  ])("%s documents has on the 3D transform reader", (file, heading, nextHeading) => {
    const text = readFileSync(path.join(repoRoot, file), "utf8");
    const start = text.indexOf(`\n${heading}\n`);
    expect([file, start >= 0]).toEqual([file, true]);
    const end = text.indexOf(`\n${nextHeading}\n`, start);
    expect([file, end > start]).toEqual([file, true]);
    expect(text.slice(start, end)).toContain("has(");
  });

  it.each(["docs/essentials/engine.md", "docs/fr/essentials/engine.md"])(
    "%s teaches renderers the transform:3d reader and useTransform3D",
    (file) => {
      const text = readFileSync(path.join(repoRoot, file), "utf8");
      expect(text).toContain("engine.inject('transform:3d')");
      expect(text).toContain("useTransform3D()");
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s names both transform readers under CORE:TRANSFORM_REF_INVALID",
    (file) => {
      const text = readFileSync(path.join(repoRoot, file), "utf8");
      const start = text.indexOf("### CORE:TRANSFORM_REF_INVALID");
      expect(start).toBeGreaterThanOrEqual(0);
      const next = text.indexOf("\n- `CORE:", start);
      const section = text.slice(start, next === -1 ? undefined : next);
      expect(section).toContain("`transform:2d`");
      expect(section).toContain("`transform:3d`");
    },
  );

  it("the engine page tells an ssr build to keep @gwenjs/core external, EN and FR", () => {
    const pages = [
      { file: "docs/essentials/engine.md", heading: "## Headless / server" },
      { file: "docs/fr/essentials/engine.md", heading: "## Sans affichage / serveur" },
    ];
    for (const { file, heading } of pages) {
      const text = readFileSync(path.join(repoRoot, file), "utf8");
      const start = text.indexOf(`\n${heading}\n`);
      expect([file, start >= 0]).toEqual([file, true]);
      const end = text.indexOf("\n## ", start + heading.length + 2);
      expect([file, end > start]).toEqual([file, true]);
      const section = text.slice(start, end);
      for (const needle of [
        "ssr.noExternal",
        "ssr.external",
        "@gwenjs/core",
        "CORE:WASM_LOAD_ERROR",
      ]) {
        expect([file, needle, section.includes(needle)]).toEqual([file, needle, true]);
      }
    }
  });

  it.each([
    "docs/essentials/engine.md",
    "docs/fr/essentials/engine.md",
    "docs/essentials/actors.md",
    "docs/fr/essentials/actors.md",
  ])("%s does not teach the raw frame.transforms2D field", (file) => {
    const text = readFileSync(path.join(repoRoot, file), "utf8");
    expect(text).not.toContain("transforms2D");
  });
});
