import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import ts from "typescript";
import { expect, it } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import {
  editManifest,
  fixtureOpener,
  SLOW_TEST_MS,
  writeDeep,
  writeSource,
} from "./helpers/fixture.js";
import { importSpecifiers } from "./helpers/import-scan.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string): string => readFileSync(path.join(root, file), "utf8");

/** A module of `src`, or `{}` when it is absent: the test then fails on its assertion. */
const src = async <T>(name: string): Promise<Partial<T>> => {
  const file = `../src/${name}.js`;
  return import(/* @vite-ignore */ file).catch(() => ({}));
};
const png = () => src<typeof import("../src/drawing/png.js")>("drawing/png");
const cases = () => src<typeof import("../src/drawing/cases.js")>("drawing/cases");
const drawing = () => src<typeof import("../src/drawing.js")>("drawing");
const openFixture = fixtureOpener();

const BROWSER_GLOBALS = new Set([
  "window",
  "document",
  "navigator",
  "location",
  "globalThis",
  "requestAnimationFrame",
  "devicePixelRatio",
  "innerWidth",
  "innerHeight",
  "performance",
  "Image",
  "HTMLCanvasElement",
  "OffscreenCanvas",
]);
const RENDERER_NAMES = /renderer-(html|canvas|three)|\b(pixi|three)\b/i;

/** The browser globals that `file` names in its code, comments excepted. */
function browserGlobals(file: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && BROWSER_GLOBALS.has(node.text)) found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true));
  return found;
}

const nodeImports = (file: string): string[] =>
  importSpecifiers(read(file)).filter(
    (specifier) => specifier.startsWith("node:") || builtinModules.includes(specifier),
  );

function present<T>(value: T | undefined, name: string): T {
  expect(value, `${name} is exported`).toBeDefined();
  if (value === undefined) throw new Error(name);
  return value;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, data, Buffer.alloc(4)]);
}

interface Png {
  readonly width: number;
  readonly height: number;
  /** `bpp` bytes for each pixel, row by row. */
  readonly pixels: Uint8Array;
  readonly bpp?: number;
  /** The filter type of each row, in turn. */
  readonly filters?: readonly number[];
  /** Depth, colour type, interlace, written as given. */
  readonly header?: readonly [number, number, number];
  readonly idats?: number;
}

function encode({ width, height, pixels, bpp = 4, filters = [0], header, idats = 1 }: Png): Buffer {
  const [depth, colour, interlace] = header ?? [8, bpp === 4 ? 6 : 2, 0];
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([depth, colour, 0, 0, interlace], 8);
  const stride = width * bpp;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const filter = filters[y % filters.length] ?? 0;
    raw[y * (stride + 1)] = filter;
    const at = (x: number, row: number): number =>
      x < 0 || row < 0 ? 0 : (pixels[row * stride + x] ?? 0);
    for (let x = 0; x < stride; x++) {
      const [a, b, c] = [at(x - bpp, y), at(x, y - 1), at(x - bpp, y - 1)];
      const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const predicted = [0, a, b, (a + b) >> 1, paeth][filter] ?? 0;
      raw[y * (stride + 1) + 1 + x] = at(x, y) - predicted;
    }
  }
  const packed = deflateSync(raw);
  const size = Math.ceil(packed.length / idats);
  const parts = Array.from({ length: idats }, (_, i) =>
    chunk("IDAT", packed.subarray(i * size, (i + 1) * size)),
  );
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", ihdr), ...parts, chunk("IEND", Buffer.alloc(0))]);
}

it("reads PNG", async () => {
  const readPng = present((await png()).readPng, "readPng");
  const [width, height] = [4, 10];
  for (const bpp of [3, 4]) {
    const pixels = Uint8Array.from(
      { length: width * height * bpp },
      (_, i) => (i * i * 7 + i) % 256,
    );
    const picture = readPng(
      encode({ width, height, pixels, bpp, filters: [0, 1, 2, 3, 4], idats: 3 }),
    );
    const rgba = Array.from({ length: width * height }, (_, i) => [
      ...pixels.subarray(i * bpp, i * bpp + 3),
      bpp === 4 ? (pixels[i * bpp + 3] ?? 0) : 255,
    ]).flat();
    expect([picture?.width, picture?.height, picture && [...picture.data]]).toEqual([
      width,
      height,
      rgba,
    ]);
  }
});

it("refuses other PNG data", async () => {
  const readPng = present((await png()).readPng, "readPng");
  const pixels = new Uint8Array(16).fill(9);
  const good = encode({ width: 2, height: 2, pixels });
  const refused: Record<string, Uint8Array> = {
    signature: Uint8Array.from(good, (byte, i) => (i === 1 ? 0 : byte)),
    "16-bit": encode({ width: 2, height: 2, pixels, header: [16, 6, 0] }),
    grey: encode({ width: 2, height: 2, pixels, header: [8, 0, 0] }),
    palette: encode({ width: 2, height: 2, pixels, header: [8, 3, 0] }),
    interlace: encode({ width: 2, height: 2, pixels, header: [8, 6, 1] }),
    "filter 5": encode({ width: 2, height: 2, pixels, filters: [5] }),
    "cut file": good.subarray(0, good.length - 20),
    // Byte 41 is the first of the zlib data: it cannot be inflated.
    "bad zlib data": Uint8Array.from(good, (byte, i) => (i === 41 ? 0 : byte)),
    // Byte 23 is the height: the header says 3 rows, the data holds 2.
    "short rows": encode({ width: 2, height: 2, pixels }).fill(3, 23, 24),
  };
  // No picture and no throw: `checkDrawing` makes the finding.
  const results = Object.entries(refused).map(([name, bytes]) => {
    try {
      return [name, readPng(bytes)];
    } catch (error) {
      return [name, String(error)];
    }
  });
  expect(results).toEqual(Object.keys(refused).map((name) => [name, undefined]));
});

const NAMES = [
  "size",
  "anchor",
  "anchor-outside",
  "order",
  "opacity",
  "visible",
  "round",
  "no-transform",
  "rotation",
  "scale",
  "sleep",
  "pool",
  "modal-pool",
  "equal-order",
  "half-order",
  "pool-no-transform",
  "modal-pool-no-transform",
  "woke",
  "reused",
];

it("case list", async () => {
  const { CASES, shapesOf } = await cases();
  const all = present(CASES, "CASES");
  expect(all.map((each) => each.name)).toEqual(NAMES);
  const shapes = present(shapesOf, "shapesOf");
  for (const [index, { name, points }] of all.entries()) {
    expect(points.length, `${name} has points`).toBeGreaterThan(0);
    expect(shapes(index).length, `${name} shows a shape`).toBeGreaterThan(0);
  }
});

const [RED, BLUE, GREEN] = ["#c81e5a", "#1e5ac8", "#1ea05a"];

it("shapes back to front", async () => {
  const shapesOf = present((await cases()).shapesOf, "shapesOf");
  const of = (name: string) => shapesOf(NAMES.indexOf(name));
  const colours = (name: string): string[] => of(name).map((shape) => shape.color);
  // `set` is applied: a new size, a look hidden, and the same `order` keeps the last one in front.
  expect(of("size").map(({ w, h }) => [w, h])).toEqual([
    [40, 24],
    [50, 30],
  ]);
  expect(colours("equal-order")).toEqual([RED, BLUE]);
  expect(of("half-order").map((shape) => [shape.order, shape.color])).toEqual([
    [0, RED],
    [0.5, GREEN],
    [1, BLUE],
  ]);
  // Only the control look is left.
  for (const name of ["visible", "sleep", "pool", "modal-pool"]) {
    expect([name, ...colours(name)]).toEqual([name, BLUE]);
  }
  expect(of("no-transform")).toMatchObject([{ x: 400, y: 240, turn: 0, sx: 1, sy: 1 }]);
});

it("computed colours", async () => {
  const module = await cases();
  const colourAt = present(module.colourAt, "colourAt");
  const shapesOf = present(module.shapesOf, "shapesOf");
  const pointsOf = present(module.pointsOf, "pointsOf");
  const [white, red, blue, green] = ["255,255,255", "200,30,90", "30,90,200", "30,160,90"];
  // One colour for each point of each case, in the order of its points.
  const known: Record<string, readonly string[]> = {
    size: [red, blue, white],
    anchor: [red, blue, white],
    "anchor-outside": [red, blue, white],
    order: [red, red, blue],
    // Half red over blue, half red over white, then the blue alone.
    opacity: ["115,60,145", "228,143,173", blue],
    visible: [blue, white, white],
    round: [red, red, white],
    "no-transform": [green, white],
    rotation: [red, red, white],
    scale: [red, white],
    sleep: [blue, white],
    pool: [blue, white],
    "modal-pool": [blue, white],
    "equal-order": [blue, red, blue],
    "half-order": [blue, green, red],
    "pool-no-transform": [white, blue],
    "modal-pool-no-transform": [white, blue],
    woke: [red, blue],
    // The second life: half green over white. The place of the first one is empty.
    reused: [white, "143,208,173", blue],
  };
  const drawn = NAMES.map((name, index) => [
    name,
    pointsOf(index).map(([x, y]) =>
      colourAt(shapesOf(index), x + 0.5, y + 0.5, [255, 255, 255]).join(),
    ),
  ]);
  expect(Object.fromEntries(drawn)).toEqual(known);
});

it("cases keep to no platform", async () => {
  present((await cases()).CASES, "CASES");
  const file = "src/drawing/cases.ts";
  expect(nodeImports(file)).toEqual([]);
  expect(browserGlobals(file)).toEqual([]);
  expect(read(file)).not.toMatch(RENDERER_NAMES);
});

it("drawing entries are exported", async () => {
  const manifest: unknown = JSON.parse(read("package.json"));
  const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
  expect(manifest).toHaveProperty(["exports", "./drawing"], {
    types: "./dist/drawing.d.ts",
    import: "./dist/drawing.js",
  });
  expect(read("vite.config.ts")).toContain("src/drawing.ts");
  expect(snapshot).toHaveProperty(["./drawing", "values"], ["DRAWING_VIEWPORT", "checkDrawing"]);
  const node = await drawing();
  expect(node.DRAWING_VIEWPORT).toEqual({ width: 800, height: 480 });
  expect(node.checkDrawing).toBeTypeOf("function");
});

/** `entry` and every file of `src` it reaches by a relative import. */
function reached(entry: string, seen = new Set<string>()): Set<string> {
  const file = `src/${entry}`;
  expect(existsSync(path.join(root, file)), `${file} exists`).toBe(true);
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const specifier of importSpecifiers(read(file))) {
    if (!specifier.startsWith(".")) continue;
    reached(path.join(path.dirname(entry), specifier.replace(/\.js$/, ".ts")), seen);
  }
  return seen;
}

it("platforms", () => {
  const node = [...reached("drawing.ts")];
  expect(node.flatMap(browserGlobals)).toEqual([]);
  // The files of the drawing suite: a shared table may hold the English word "three".
  for (const file of node.filter((each) => each.startsWith("src/drawing"))) {
    expect(read(file), file).not.toMatch(RENDERER_NAMES);
  }
});

const [WIDTH, HEIGHT] = [800, 480];
const white = (): Uint8Array => new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
const clear = (): Uint8Array => new Uint8Array(WIDTH * HEIGHT * 4);
const screen = (pixels: Uint8Array): Buffer => encode({ width: WIDTH, height: HEIGHT, pixels });
const dataUrl = (png: Buffer): string => `data:image/png;base64,${png.toString("base64")}`;

/** A page whose reference and screenshot are the PNG files given. */
function page(reference: Buffer, shot: Buffer, density = 1) {
  const state = {
    page: true,
    width: WIDTH,
    height: HEIGHT,
    density,
    reference: dataUrl(reference),
  };
  return {
    evaluate: () => Promise.resolve(state),
    screenshot: () => Promise.resolve(shot),
  };
}

const refusal = (message: string) => [
  { code: "CONFORMANCE:DRAWING", message, hint: expect.any(String) },
];

it("wrong reference", async () => {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  // The reference and the screen agree, on nothing: only the computed points can tell.
  const findings = await checkDrawing(page(screen(clear()), screen(white())), { density: 1 });
  expect(findings.map((finding) => finding.message.split(" at ")[0])).toEqual(
    NAMES.map((name) => `case "${name}": the reference is wrong`),
  );
  // The first computed point of the first case, in CSS pixels.
  expect(findings[0]?.message).toBe('case "size": the reference is wrong at (45, 80)');
  // The renderer draws none of the reference: the hint does not send its author to it.
  expect([...new Set(findings.map((finding) => finding.hint))]).toEqual([
    "The canvas of the browser or the suite is at fault, not your renderer.",
  ]);
});

/** A reference right at the computed points and clear elsewhere, and the screen it gives. */
async function agreeing(density = 1) {
  const module = await cases();
  const colourAt = present(module.colourAt, "colourAt");
  const shapesOf = present(module.shapesOf, "shapesOf");
  const pointsOf = present(module.pointsOf, "pointsOf");
  const [width, height] = [WIDTH * density, HEIGHT * density];
  const reference = new Uint8Array(width * height * 4);
  const shot = new Uint8Array(width * height * 4).fill(255);
  for (const index of NAMES.keys()) {
    for (const [x, y] of pointsOf(index)) {
      const half = 0.5 / density;
      const rgb = colourAt(shapesOf(index), x + half, y + half, [255, 255, 255]);
      const at = (y * width + x) * density * 4;
      reference.set([...rgb, 255], at);
      shot.set([...rgb, 255], at);
    }
  }
  return { width, height, reference, shot };
}

it("tolerance", async () => {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  const { reference, shot } = await agreeing();
  const off = (by: number): Buffer => {
    const copy = shot.slice();
    copy[(5 * WIDTH + 7) * 4] = 255 - by;
    return screen(copy);
  };
  expect(await checkDrawing(page(screen(reference), off(24)), { density: 1 })).toEqual([]);
  expect(await checkDrawing(page(screen(reference), off(25)), { density: 1 })).toEqual(
    refusal('case "size": 1 pixel differs from the reference, the first at (7, 5)'),
  );
});

it(
  "one case owns each pixel",
  async () => {
    const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
    // [density, x, y, owner], in device pixels: both sides of each limit between two cases, and
    // the top of a cell that gives a band.
    const pixels = [
      [1, 330, 199, "pool-no-transform"],
      [1, 330, 200, "no-transform"],
      [1, 330, 279, "no-transform"],
      [1, 330, 280, "modal-pool-no-transform"],
      [1, 10, 320, "sleep"],
      [1, 10, 439, "sleep"],
      [1, 10, 440, "woke"],
      [1, 170, 320, "pool"],
      [1, 170, 439, "pool"],
      [1, 170, 440, "reused"],
      [2, 660, 399, "pool-no-transform"],
      [2, 660, 400, "no-transform"],
    ] as const;
    const pictures = [await agreeing(1), await agreeing(2)] as const;
    const found = [];
    for (const [density, x, y] of pixels) {
      const { width, height, reference, shot } = pictures[density - 1] ?? pictures[0];
      const off = shot.slice();
      off[(y * width + x) * 4] = 0;
      const target = page(
        encode({ width, height, pixels: reference }),
        encode({ width, height, pixels: off }),
        density,
      );
      found.push(await checkDrawing(target, { density }));
    }
    expect(found).toEqual(
      pixels.map(([, x, y, name]) =>
        refusal(`case "${name}": 1 pixel differs from the reference, the first at (${x}, ${y})`),
      ),
    );
  },
  SLOW_TEST_MS,
);

it("refused screenshot", async () => {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  const good = screen(white());
  const bad = Buffer.from("not a PNG");
  const small = encode({ width: 2, height: 2, pixels: new Uint8Array(16) });
  const check = (reference: Buffer, shot: Buffer) =>
    checkDrawing(page(reference, shot), { density: 1 }).catch((error: unknown) => String(error));
  expect(await check(good, bad)).toEqual(refusal("the screenshot is not a PNG that can be read"));
  expect(await check(good, small)).toEqual(refusal("the screenshot is 2x2"));
  const reference = refusal("the reference of the page is not a PNG of the viewport");
  expect(await check(bad, good)).toEqual(reference);
  expect(await check(small, good)).toEqual(reference);
});

it("density other than 1 or 2", async () => {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  for (const density of [0, 1.5, 3]) {
    const findings = await checkDrawing(page(screen(clear()), screen(white()), density), {
      density,
    });
    expect(findings).toEqual(refusal(`density ${density} is not 1 or 2`));
  }
});

it(
  "test files import the drawing entries",
  async () => {
    const fixture = await openFixture();
    await editManifest(fixture.root, (manifest) => {
      manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
    });
    const lines = [
      'import { checkDrawing } from "@gwenjs/plugin-conformance/drawing";',
      "export { checkDrawing };",
      "",
    ].join("\n");
    await writeSource(fixture.root, "src/a.ts", lines);
    await writeDeep(fixture.root, "tests/drawing.test.ts", lines);
    const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const imports = report.findings
      .filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"))
      .map((finding) => `${finding.code} ${finding.file}:${finding.line}`);
    // The entry is for tests: `src` may not import it.
    expect(imports).toEqual(["CONFORMANCE:IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  },
  SLOW_TEST_MS,
);

it("drawing page entry is exported", async () => {
  const manifest: unknown = JSON.parse(read("package.json"));
  const snapshot: unknown = JSON.parse(read("public-api.snap.json"));
  expect(manifest).toHaveProperty(["exports", "./drawing-page"], {
    types: "./dist/drawing-page.d.ts",
    import: "./dist/drawing-page.js",
  });
  expect(read("vite.config.ts")).toContain("src/drawing-page.ts");
  expect(snapshot).toHaveProperty(["./drawing-page", "values"], ["drawingPage"]);
  const page = await src<typeof import("../src/drawing-page.js")>("drawing-page");
  expect(Object.keys(page)).toEqual(["drawingPage"]);
  expect(page.drawingPage).toBeTypeOf("function");
});

it("the drawing page keeps to the browser", () => {
  const files = [...reached("drawing-page.ts")];
  expect(files.flatMap(nodeImports)).toEqual([]);
  for (const file of files.filter((each) => each.startsWith("src/drawing"))) {
    expect(read(file), file).not.toMatch(RENDERER_NAMES);
  }
});

it(
  "test files import the drawing page entry",
  async () => {
    const fixture = await openFixture();
    await editManifest(fixture.root, (manifest) => {
      manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
    });
    const lines = [
      'import { drawingPage } from "@gwenjs/plugin-conformance/drawing-page";',
      "export { drawingPage };",
      "",
    ].join("\n");
    await writeSource(fixture.root, "src/a.ts", lines);
    await writeDeep(fixture.root, "tests/drawing.test.ts", lines);
    const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const imports = report.findings
      .filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"))
      .map((finding) => `${finding.code} ${finding.file}:${finding.line}`);
    // The entry is for tests: `src` may not import it
    expect(imports).toEqual(["CONFORMANCE:IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  },
  SLOW_TEST_MS,
);

it("a page with no drawingPage says how to fix it", async () => {
  const checkDrawing = present((await drawing()).checkDrawing, "checkDrawing");
  const state = { page: false, width: WIDTH, height: HEIGHT, density: 1, reference: "" };
  const target = {
    evaluate: () => Promise.resolve(state),
    screenshot: () => Promise.resolve(screen(white())),
  };
  const [finding] = await checkDrawing(target, { density: 1 });
  expect(finding?.hint).toContain('the scene "drawing-cover"');
  expect(finding?.hint).toContain('{ overlay: "modal" }');
  expect(finding?.hint).not.toContain("drawingCover");
});

it("the README names the drawing suite", () => {
  const readme = read("README.md");
  for (const name of [
    "`@gwenjs/plugin-conformance/drawing`",
    "`@gwenjs/plugin-conformance/drawing-page`",
    "`checkDrawing`",
    "`drawingPage(visual)`",
  ]) {
    expect(readme).toContain(name);
  }
});
