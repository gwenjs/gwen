import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const EN_FILE = "docs/api/renderer-core.md";
const FR_FILE = "docs/fr/api/renderer-core.md";
const FILES = [EN_FILE, FR_FILE];
const FENCES_PER_PAGE = 41;
const PAGES = guardedPagesOnDisk().filter((page) => FILES.includes(page.file));
/** The direction of the world y in each projection, as each page says it. */
const Y_DIRECTION: Record<string, string> = {
  [EN_FILE]:
    "World y goes up the screen with a perspective camera and down it with an orthographic one: " +
    "not turned, a point of the top half gives `direction.y > 0` in perspective, and an " +
    "`origin.y` under the camera's in orthographic.",
  [FR_FILE]:
    "Le y du monde monte à l'écran avec une caméra perspective et descend avec une " +
    "orthographique : non tournée, un point de la moitié haute donne `direction.y > 0` en " +
    "perspective, et un `origin.y` sous celui de la caméra en orthographique.",
};
/** What each page says of `screenToWorld`: a tilted camera, then the first steps. */
const WORLD_LIMITS: Record<string, string[]> = {
  [EN_FILE]: [
    "On a camera turned about x or y, the point is on the plane of the camera and `z` is not " +
      "its `z`: use `screenToRay`.",
    "In the first step of the game none is known, and the call throws. After `replace`, in the " +
      "first step of a scene that brings its camera, it still reads the camera of the scene that " +
      "left.",
  ],
  [FR_FILE]: [
    "Sur une caméra tournée autour de x ou y, le point est sur le plan de la caméra et `z` " +
      "n'est pas son `z` : utilisez `screenToRay`.",
    "Au premier pas du jeu, aucune n'est connue et l'appel lève une erreur. Après `replace`, " +
      "au premier pas d'une scène qui apporte sa caméra, il lit encore la caméra de la scène " +
      "quittée.",
  ],
};

function page(file: string): GuidePage {
  const found = PAGES.find((entry) => entry.file === file);
  if (found === undefined) throw new Error(`${file} is not on disk`);
  return found;
}

function fencesOf(pages: readonly GuidePage[], file: string): Fence[] {
  return collectGuarded(pages).fences.filter((fence) => fence.file === file);
}

/** The compile failures of the guarded fences of `file`, among `pages`. */
function failuresOf(pages: readonly GuidePage[], file: string): string[] {
  return checkFences(fencesOf(pages, file)).map((failure) => failure.message);
}

/** `pages` with `from` replaced by `to` in `file`; `from` must occur once, so the edit is real. */
function mutated(file: string, from: string, to: string): GuidePage[] {
  const target = page(file);
  expect(target.markdown.split(from)).toHaveLength(2);
  return PAGES.map((entry) =>
    entry.file === file ? { file, markdown: target.markdown.replace(from, to) } : entry,
  );
}

/** Drifts that must fail the check on both pages: each edits the guarded fence of one name. */
const DRIFTS: { name: string; from: string; to: string }[] = [
  // intro: the import of the version constant
  {
    name: "intro",
    from: "import { RENDERER_CONTRACT_VERSION } from '@gwenjs/schema'",
    to: "import { RENDERER_CONTRACT_VERSIONS } from '@gwenjs/schema'",
  },
  // constant: the value
  {
    name: "RENDERER_CONTRACT_VERSION",
    from: "export declare const RENDERER_CONTRACT_VERSION: 2",
    to: "export declare const RENDERER_CONTRACT_VERSION: 3",
  },
  // RendererService: a member type, then an optional member
  {
    name: "RendererService contractVersion",
    from: "readonly contractVersion: number",
    to: "readonly contractVersion: string",
  },
  { name: "RendererService kind", from: "readonly kind?: RendererKind", to: "" },
  // LayerDef: an optional member removed
  { name: "LayerDef scope", from: "scope?: 'viewport' | 'global'", to: "" },
  // RendererKind: a union member
  {
    name: "RendererKind",
    from: "type RendererKind = 'layers' | 'surface'",
    to: "type RendererKind = 'layers'",
  },
  // RenderView: a union member
  {
    name: "RenderView eye",
    from: "eye: 'left' | 'right' | 'none'",
    to: "eye: 'left' | 'right'",
  },
  // writeCameraViews: the return type
  { name: "writeCameraViews", from: "out: RenderView[]): number", to: "out: RenderView[]): void" },
  // readCameraPose: the return type
  {
    name: "readCameraPose",
    from: "camera: CameraState): CameraPose",
    to: "camera: CameraState): number",
  },
  // screenToWorld: the return type
  { name: "screenToWorld", from: "viewportId?: string): Vec3", to: "viewportId?: string): void" },
  // screenToRay: the return type
  { name: "screenToRay", from: "{ origin: Vec3; direction: Vec3 }", to: "{ origin: Vec3 }" },
  // Stats: a member read
  {
    name: "Stats",
    from: "const totalDrawCalls: number = stats.totalDrawCalls",
    to: "const totalDrawCalls: number = stats.totalDraws",
  },
];

describe("guarded renderer-core pages", () => {
  it("the renderer-core pages carry one page marker and no section marker", () => {
    for (const file of FILES) {
      const markers = page(file).markdown.match(/docs-check: guarded/g)?.length ?? 0;
      expect({ file, markers }).toEqual({ file, markers: 0 });
    }
    expect(collectGuarded(PAGES).problems).toEqual([]);
  });

  it("the renderer-core pages hold 41 check fences with equal EN and FR sequences", () => {
    const tags = (file: string): (Fence["tag"] | undefined)[] =>
      fencesOf(PAGES, file).map((fence) => fence.tag);
    for (const file of FILES) {
      expect({ file, tags: tags(file) }).toEqual({
        file,
        tags: Array.from({ length: FENCES_PER_PAGE }, () => "check"),
      });
      const untagged = extractFences(page(file).markdown, file).filter(
        (fence) => fence.language === "ts" && fence.tag === null,
      );
      expect({ file, untagged: untagged.length }).toEqual({ file, untagged: 0 });
    }
    expect(tags(FR_FILE)).toEqual(tags(EN_FILE));
    expect(collectGuarded(PAGES).problems).toEqual([]);
  });

  it("the 41 guarded renderer-core fences compile", () => {
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(failuresOf(PAGES, file)).toEqual([]);
    }
  });

  it("the pages document screenToRay", () => {
    for (const file of FILES) {
      const after = page(file).markdown.split("{#screentoray}")[1] ?? "";
      const section = (after.split(/^##/m)[0] ?? "").replace(/\s+/g, " ");
      const present = ["screenToRay(", Y_DIRECTION[file] ?? ""].filter((text) =>
        section.includes(text),
      );
      expect({ file, present: present.length }).toEqual({ file, present: 2 });
    }
  });

  it("the pages document screenToWorld", () => {
    for (const file of FILES) {
      const after = page(file).markdown.split("{#screentoworld}")[1] ?? "";
      const section = (after.split(/^##/m)[0] ?? "").replace(/\s+/g, " ");
      const wanted = ["screenToWorld(", ...(WORLD_LIMITS[file] ?? [])];
      const present = wanted.filter((text) => section.includes(text));
      expect({ file, present }).toEqual({ file, present: wanted });
    }
  });

  it("a drift in defineRendererService or RenderHostPlugin fails the check", () => {
    const drifts = [
      // the factory takes one more argument
      { from: "factory: (opts: Options) =>", to: "factory: (opts: Options, layer: string) =>" },
      // the returned service type
      { from: "RendererServiceInstance<TExtension>", to: "ManagedRendererService" },
      // the extension bound
      { from: "TExtension extends object = {}", to: "TExtension extends string = ''" },
      // a member of the host options
      {
        from: "viewports?: Record<string, ViewportRegion>",
        to: "views?: Record<string, ViewportRegion>",
      },
      // the container type of the host options
      { from: "container?: HTMLElement", to: "container?: string" },
      // the return type of the plugin
      { from: "=> GwenPlugin", to: "=> string" },
      // the options argument of the plugin turns required
      { from: "(options?: RenderHostOptions)", to: "(options: RenderHostOptions)" },
    ];
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(failuresOf(PAGES, file)).toEqual([]);
      for (const drift of drifts) {
        const failures = failuresOf(mutated(file, drift.from, drift.to), file);
        expect({ file, drift: drift.from, failed: failures.length > 0 }).toEqual({
          file,
          drift: drift.from,
          failed: true,
        });
      }
    }
  });

  it("a drift in the intro, constants, interfaces or stats fences fails the check", () => {
    for (const file of FILES) {
      expect(fencesOf(PAGES, file)).toHaveLength(FENCES_PER_PAGE);
      expect(failuresOf(PAGES, file)).toEqual([]);
      for (const drift of DRIFTS) {
        const failures = failuresOf(mutated(file, drift.from, drift.to), file);
        expect({ file, drift: drift.name, failed: failures.length > 0 }).toEqual({
          file,
          drift: drift.name,
          failed: true,
        });
      }
    }
  });
});
