import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { deflateSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import {
  editManifest,
  fixtureOpener,
  SLOW_TEST_MS,
  writeDeep,
  writeSource,
} from "./helpers/fixture.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string): string => readFileSync(path.join(root, file), "utf8");
const openFixture = fixtureOpener();
const ENTRY = "@gwenjs/plugin-conformance/backdrop";

it(
  "backdrop check entry",
  async () => {
    expect(JSON.parse(read("package.json"))).toHaveProperty(["exports", "./backdrop"], {
      types: "./dist/backdrop.d.ts",
      import: "./dist/backdrop.js",
    });
    expect(read("vite.config.ts")).toContain("src/backdrop.ts");
    expect(JSON.parse(read("public-api.snap.json"))).toHaveProperty(
      ["./backdrop", "values"],
      ["DRAWING_VIEWPORT", "checkBackdrop"],
    );
    expect(read("README.md")).toContain("### `./backdrop`\n");

    // The entry is for tests: `src` may not import it.
    const fixture = await openFixture();
    await editManifest(fixture.root, (manifest) => {
      manifest.devDependencies = { "@gwenjs/plugin-conformance": "*" };
    });
    const lines = `import { checkBackdrop } from "${ENTRY}";\nexport { checkBackdrop };\n`;
    await writeSource(fixture.root, "src/a.ts", lines);
    await writeDeep(fixture.root, "tests/backdrop.test.ts", lines);
    const report = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const imports = report.findings
      .filter((finding) => finding.code.startsWith("CONFORMANCE:IMPORT_"))
      .map((finding) => `${finding.code} ${finding.file}:${finding.line}`);
    expect(imports).toEqual(["CONFORMANCE:IMPORT_FOREIGN_PLUGIN src/a.ts:1"]);
  },
  SLOW_TEST_MS,
);

it("backdrop check error text", () => {
  const texts =
    read("errors.table.json").split('"name": "DRAWING",')[1]?.split("\n").slice(1, 3) ?? [];
  expect(texts).toHaveLength(2);
  // "of" in English, "de" in French.
  for (const [at, text] of texts.entries()) {
    expect(text).toContain(`\`checkBackdrop\` ${at === 0 ? "of" : "de"} \`${ENTRY}\``);
  }
});

it("backdrop scenery error text", () => {
  const texts =
    read("errors.table.json").split('"name": "DRAWING",')[1]?.split("\n").slice(1, 3) ?? [];
  expect(texts).toHaveLength(2);
  for (const [at, text] of texts.entries()) {
    // What it says of `checkBackdrop`, the last function it names.
    const said = text.split(`\`checkBackdrop\` ${at === 0 ? "of" : "de"} \`${ENTRY}\``)[1];
    expect(said).toContain(at === 0 ? "scenery" : "image de décor");
  }
});

/** A black screenshot of the viewport, with one white pixel when a picture shows. */
function screen(picture: boolean): Buffer {
  const raw = Buffer.alloc(1120 * (1 + 800 * 3));
  if (picture) raw.fill(255, 1, 4);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(800);
  header.writeUInt32BE(1120, 4);
  header.set([8, 2], 8);
  // The check reads no CRC: four bytes of 0 are in its place.
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]);
  };
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", deflateSync(raw))]);
}

it("backdrop check waits less after a blank step", async () => {
  const { checkBackdrop } = await import("../src/backdrop.js");
  const [empty, drawn] = [screen(false), screen(true)];
  vi.useFakeTimers();
  try {
    /** The time of the fake clock at which each step is asked. */
    const asked: number[] = [];
    const target = {
      evaluate: async () => {
        asked.push(Date.now());
        return "shown 800x1120 1";
      },
      // The second and the third step show nothing.
      screenshot: async () => (asked.length === 2 || asked.length === 3 ? empty : drawn),
    };
    const check = checkBackdrop(target, { density: 1 });
    await vi.runAllTimersAsync();
    const blanks = (await check)
      .map(({ message }) => message)
      .filter((message) => message.includes("no picture"));
    const took = asked.slice(1, 4).map((at, step) => at - (asked[step] ?? 0));
    expect(took).toEqual([0, 5000, 1000]);
    expect(blanks).toEqual([
      'case "map": at step "map-1", no picture shows',
      'case "map": at step "map-1.5", no picture shows',
    ]);
  } finally {
    vi.useRealTimers();
  }
});

it("backdrop check unread page", async () => {
  const file = "../src/backdrop.js";
  // `{}` when the entry is absent: the test then fails on its assertion.
  const entry: Partial<typeof import("../src/backdrop.js")> = await import(
    /* @vite-ignore */ file
  ).catch(() => ({}));
  expect(entry.checkBackdrop, "checkBackdrop is exported").toBeDefined();
  if (!entry.checkBackdrop) return;
  expect(entry.DRAWING_VIEWPORT).toEqual({ width: 800, height: 1120 });

  // A PNG of 64 by 32 pixels: readable, and not the size of the viewport.
  const { SHEET } = await import("../src/backdrop/steps.js");
  const small = Buffer.from(SHEET.url?.split(",")[1] ?? "", "base64");
  const noPng = new Uint8Array([1, 2, 3]);
  interface Page {
    /** `undefined`: the page runs no `backdropPage`. */
    readonly show?: (() => Promise<boolean>) | undefined;
    readonly width?: number;
    readonly height?: number;
    readonly density?: number;
  }
  /** A page that runs the script of `checkBackdrop`, its timers fired at once. */
  const evaluated = (page: Page, waits: number[]) => (script: string) => {
    const show = "show" in page ? page.show : () => Promise.resolve(true);
    return Promise.resolve<unknown>(
      runInNewContext(script, {
        innerWidth: page.width ?? 800,
        innerHeight: page.height ?? 1120,
        devicePixelRatio: page.density ?? 1,
        __gwenBackdrop: show,
        requestAnimationFrame: (next: () => void) => setImmediate(next),
        setTimeout: (next: () => void, ms: number) => {
          waits.push(ms);
          setImmediate(next);
        },
      }),
    );
  };
  const rows: readonly (readonly [page: Page, density: number, shot: Uint8Array, says: string])[] =
    [
      [{ show: undefined }, 1, noPng, "does not run backdropPage"],
      [{ show: () => new Promise(() => {}) }, 1, noPng, 'the step "map-0.75" is never ready'],
      [{ show: () => Promise.resolve(false) }, 1, noPng, 'does not know the step "map-0.75"'],
      [{ density: 2 }, 1, noPng, "density 2, not 1"],
      [{ width: 400, height: 300 }, 1, noPng, "the page is 400x300"],
      [{}, 0, noPng, "density 0 is not 1 or 2"],
      [{}, 3, noPng, "density 3 is not 1 or 2"],
      [{}, 1, noPng, "not a PNG"],
      [{}, 1, small, "the screenshot is 64x32"],
    ];
  const one = (says: string): unknown => [
    {
      code: "CONFORMANCE:DRAWING",
      message: expect.stringContaining(says),
      hint: expect.any(String),
    },
  ];
  for (const [page, density, shot, says] of rows) {
    const waits: number[] = [];
    const found = await entry.checkBackdrop(
      { evaluate: evaluated(page, waits), screenshot: async () => shot },
      { density },
    );
    expect(found, says).toEqual(one(says));
    // The page is waited for 5 s, once: a wrong density asks the page for nothing.
    expect(waits, says).toEqual(density === 1 ? [5000] : []);
  }
  // A target that answers no state.
  const silent = { evaluate: async () => undefined, screenshot: async () => noPng };
  expect(await entry.checkBackdrop(silent, { density: 1 })).toEqual(one("no state"));
});
