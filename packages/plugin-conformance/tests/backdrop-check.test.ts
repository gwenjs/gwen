import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { deflateSync } from "node:zlib";
import { expect, expectTypeOf, it, vi } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { BackdropTarget, CheckBackdropOptions } from "../src/backdrop.js";
import { PLAYS, SHEET, STEPS, type Spot } from "../src/backdrop/steps.js";
import { readPng, rgbAt } from "../src/drawing/png.js";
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

// `visual` is required by the type of `backdropPage`: a page with none gets the error of its steps.
it("backdrop error text asks no visual of the page", () => {
  const texts =
    read("errors.table.json").split('"name": "DRAWING",')[1]?.split("\n").slice(1, 3) ?? [];
  expect(texts).toHaveLength(2);
  for (const [at, text] of texts.entries()) {
    const said = text.split(`\`checkBackdrop\` ${at === 0 ? "of" : "de"} \`${ENTRY}\``)[1];
    // The cause alone: the fix of the row sends the reader to the rules of `#gwen/visual`.
    const cause = said?.split('", "fix": ')[0];
    expect(cause).toContain("`backdropPage`");
    expect(cause).not.toContain("#gwen/visual");
  }
});

/** A black screenshot of the viewport: `paint` sets the bytes of its rows. */
function screenOf(paint: (raw: Buffer) => void): Buffer {
  const raw = Buffer.alloc(1120 * (1 + 800 * 3));
  paint(raw);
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

/** A black screenshot of the viewport, with one white pixel when a picture shows. */
const screen = (picture: boolean): Buffer =>
  screenOf((raw) => {
    if (picture) raw.fill(255, 1, 4);
  });

/** A screenshot that shows what `spots` asks for. */
function screenWith(spots: readonly Spot[]): Buffer {
  const sheet = readPng(Buffer.from(SHEET.url?.split(",")[1] ?? "", "base64"));
  expect(sheet).toBeDefined();
  return screenOf((raw) => {
    for (const [across, down, tile] of spots) {
      if (!sheet || typeof tile !== "number" || !tile) continue;
      const colour = rgbAt(sheet, ((tile - 1) % 4) * 16 + 8, Math.floor((tile - 1) / 4) * 16 + 8);
      raw.set(colour, (560 + down) * (1 + 800 * 3) + 1 + (400 + across) * 3);
    }
  });
}

/** Each kind of step, in the order of the steps. */
const KINDS = [
  "map",
  "gap",
  "turn",
  "parallax",
  "scenery",
  "big",
  "order",
  "early",
  "split",
  "wrong",
  "owner",
] as const;

const kindOf = (step: string): string => step.split("-")[0] ?? "";

/** What answers a request that a target caught. */
type Answer = Parameters<BackdropTarget["route"]>[1];

/** The routes of a target that no request reaches. */
const unrouted = { route: async () => {}, unroute: async () => {} };

/**
 * A check of a page that knows each step: its findings, each question as "step phase", in their
 * order, the steps asked, and how many screenshots were taken. `page` answers a question, or the
 * read of the errors after it: "read " then the question, "end " then it after the last step.
 */
async function checked(
  options: CheckBackdropOptions,
  shot: (question: string) => Buffer = () => screen(true),
  asks = true,
  page: (question: string) => unknown = () => undefined,
) {
  const { checkBackdrop } = await import("../src/backdrop.js");
  const asked: string[] = [];
  let shots = 0;
  let answer: Answer | undefined;
  const target = {
    route: async (_url: string, caught: Answer) => {
      answer = caught;
    },
    unroute: async () => {},
    evaluate: async (script: string) => {
      // The errors of the step, read once its screenshots are taken: none by default.
      if (!script.includes("show(")) {
        return page(`${script.includes("(true)") ? "end" : "read"} ${asked.at(-1)}`) ?? "";
      }
      const [, step, phase] = /show\("([^"]+)", (\d)\)/.exec(script) ?? [];
      asked.push(`${step} ${phase}`);
      // The page asks for the held picture.
      if (asks && step === "early-set" && phase === "0") {
        void answer?.({ fulfill: async () => {} });
      }
      return page(asked.at(-1) ?? "") ?? "shown 800x1120 1";
    },
    screenshot: async () => {
      shots++;
      return shot(asked.at(-1) ?? "");
    },
  };
  vi.useFakeTimers();
  try {
    const check = checkBackdrop(target, options);
    await vi.runAllTimersAsync();
    const found = await check;
    const steps = [...new Set(asked.map((question) => question.split(" ")[0]))];
    return { found, asked, steps, shots };
  } finally {
    vi.useRealTimers();
  }
}

it("backdrop check plays the steps of each kind", async () => {
  // A name that is no kind does not typecheck.
  type Only = NonNullable<CheckBackdropOptions["only"]>[number];
  expectTypeOf<Only>().toEqualTypeOf<(typeof KINDS)[number]>();
  const all = Object.keys(STEPS);
  expect(KINDS).toEqual([...new Set(all.map(kindOf))]);
  expect((await checked({ density: 1 })).steps).toEqual(all);
  for (const kind of KINDS) {
    const { steps } = await checked({ density: 1, only: [kind] });
    expect(steps, kind).toEqual(all.filter((step) => kindOf(step) === kind));
  }
});

it("backdrop check plays the order steps", async () => {
  const all = Object.keys(STEPS);
  const order = ["order-front", "order-same", "order-style"];
  // After the last picture step, and before the steps of the owners.
  expect(all.slice(all.indexOf("big-last") + 1, all.indexOf("wrong-side"))).toEqual([
    ...order,
    "early-set",
    "split-early",
    "split-late",
  ]);
  expect(all.at(-1)).toBe("owner-scene");
  const { steps } = await checked({ density: 1, only: JSON.parse('["order"]') });
  expect(steps).toEqual(order);
});

/** The finding of an error that the page gave for `step`. */
const gives = (step: string, error: string): string =>
  `case "${step.split("-")[0]}": at step "${step}", the renderer gives an error: ${error}`;

it("backdrop check gives each step its error", async () => {
  const options = { density: 1, only: ["gap"] } as const;
  // A late error of the step before comes after that of the step, and the last one after all.
  const reads: Record<string, readonly string[]> = {
    "read gap-3.7 0": ["gap-3.7 own", "gap-1.5 late one", "gap-3.7 more"],
    "end gap-0.9 0": ["gap-0.9 it left", "gap-3.7 again"],
  };
  const { found } = await checked(options, undefined, true, (question) => reads[question]);
  expect(found.map(({ message }) => message)).toEqual([
    gives("gap-1.5", "late one"),
    gives("gap-3.7", "own"),
    gives("gap-0.9", "it left"),
  ]);
  // A step with no finding of its own gets one later, before that of the next step. The screenshot
  // of `wrong-number` is not right: its error says more.
  const shot = (question: string): Buffer => {
    const right = Object.entries(PLAYS).find(([step]) => question.startsWith(step))?.[1][0] ?? [];
    return question.startsWith("wrong-number") ? screen(true) : screenWith(right);
  };
  const later: Record<string, readonly string[]> = {
    "read wrong-length 0": ["wrong-length own", "wrong-side late"],
    "read wrong-number 0": ["wrong-number own"],
  };
  const wrong = { density: 1, only: ["wrong"] } as const;
  const placed = await checked(wrong, shot, true, (question) => later[question]);
  expect(placed.found.map(({ message }) => message)).toEqual([
    gives("wrong-side", "late"),
    gives("wrong-length", "own"),
    gives("wrong-number", "own"),
  ]);
  // A step that is never ready ends the check: a late error does not hide it.
  const ended: Record<string, unknown> = {
    "gap-3.7 0": "late 800x1120 1",
    "read gap-3.7 0": ["gap-1.5 boom"],
  };
  const short = await checked(options, undefined, true, (question) => ended[question]);
  expect(short.found.map(({ message }) => message)).toEqual([
    gives("gap-1.5", "boom"),
    'the step "gap-3.7" is never ready',
  ]);
});

it("backdrop check refuses an only that plays nothing", async () => {
  // As plain JavaScript gives them.
  const rows = [
    ["[]", "`only` is empty"],
    ['["sky"]', '"sky" is not a kind of step'],
    ['["map","sky","sea"]', '"sky" is not a kind of step'],
  ] as const;
  for (const [only, message] of rows) {
    const { found, asked, shots } = await checked({ density: 1, only: JSON.parse(only) });
    expect(found, only).toEqual([
      { code: "CONFORMANCE:DRAWING", message, hint: expect.any(String) },
    ]);
    expect({ asked, shots }, only).toEqual({ asked: [], shots: 0 });
  }
});

it("backdrop check stops on a blank first step of only", async () => {
  const empty = screen(false);
  const rows = [
    [["owner"], "owner", "owner-left"],
    [["scenery"], "scenery", "scenery-one"],
    [["map"], "map", "map-0.75"],
    [["turn", "gap"], "gap", "gap-1.5"],
  ] as const;
  for (const [only, kind, step] of rows) {
    const { found, asked } = await checked({ density: 1, only }, () => empty);
    expect(found).toEqual([
      {
        code: "CONFORMANCE:DRAWING",
        message: `case "${kind}": at step "${step}", nothing shows after 5 s`,
        hint: "useTiles and useScenery draw once their picture is loaded.",
      },
    ]);
    expect(asked).toEqual([`${step} 0`]);
  }
  // A blank second phase of the first step does not stop the check, nor a blank later step.
  const right = screenWith(PLAYS["owner-left"]?.[0] ?? []);
  const later = await checked({ density: 1, only: ["owner"] }, (question) =>
    question === "owner-left 0" ? right : empty,
  );
  expect(later.steps).toEqual(Object.keys(STEPS).filter((step) => kindOf(step) === "owner"));
  expect(later.found).toHaveLength(5);
  expect(later.found[0]?.message).toMatch(/^case "owner": at step "owner-left", .*, not tile 3$/);
});

it("backdrop check plays only in the order of the steps", async () => {
  const { asked } = await checked({ density: 1, only: ["big", "gap", "big"] });
  expect(asked).toEqual(["gap-1.5 0", "gap-3.7 0", "gap-0.9 0", "big-first 0", "big-last 0"]);
});

it("backdrop check waits less after a blank step", async () => {
  const { checkBackdrop } = await import("../src/backdrop.js");
  const [empty, drawn] = [screen(false), screen(true)];
  vi.useFakeTimers();
  try {
    /** The time of the fake clock at which each step is asked. */
    const asked: number[] = [];
    const target = {
      ...unrouted,
      evaluate: async (script: string) => {
        if (!script.includes("show(")) return "";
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
      { ...unrouted, evaluate: evaluated(page, waits), screenshot: async () => shot },
      { density },
    );
    expect(found, says).toEqual(one(says));
    // The page is waited for 5 s, once: a wrong density asks the page for nothing.
    expect(waits, says).toEqual(density === 1 ? [5000] : []);
  }
  // A target that answers no state.
  const silent = { ...unrouted, evaluate: async () => undefined, screenshot: async () => noPng };
  expect(await entry.checkBackdrop(silent, { density: 1 })).toEqual(one("no state"));
});

it("backdrop check lets the held picture go", async () => {
  const { checkBackdrop } = await import("../src/backdrop.js");
  /** What happens to the target, in order. The page asks for the picture twice. */
  async function played(only: string, shot: (step: string) => Buffer) {
    const log: string[] = [];
    let answer: Parameters<BackdropTarget["route"]>[1] | undefined;
    let shown = "";
    const target = {
      route: async (url: string, caught: NonNullable<typeof answer>) => {
        log.push(`route ${url}`);
        answer = caught;
      },
      unroute: async (url: string, caught: unknown) => {
        log.push(`unroute ${url} ${caught === answer}`);
      },
      evaluate: async (script: string) => {
        if (!script.includes("show(")) return "";
        shown = /show\("([^"]+", \d)\)/.exec(script)?.[1]?.replace('",', "") ?? "";
        const fulfill = async ({ contentType }: { readonly contentType: string }) => {
          log.push(`served ${contentType}`);
        };
        for (let time = 0; shown === "early-set 0" && time < 2; time++) void answer?.({ fulfill });
        return "shown 800x1120 1";
      },
      screenshot: async () => {
        log.push(`shot ${shown}`);
        return shot(shown);
      },
    };
    const options: CheckBackdropOptions = { density: 1, only: JSON.parse(only) };
    const found = await checkBackdrop(target, options).then(
      (findings) => findings.map(({ message }) => message),
      (error: unknown) => String(error),
    );
    return { log, found };
  }
  const routed = "route **/backdrop-late.png";
  const served = "served image/png";
  const unrouting = "unroute **/backdrop-late.png true";

  const right = await played('["early"]', (step) =>
    step === "early-set 0" ? screen(false) : screenWith([[0, 116, 1]]),
  );
  expect(right.found).toEqual([]);
  // Held at the first screenshot, then each of the two requests is answered, and the route goes.
  expect(right.log.slice(0, 2)).toEqual([routed, "shot early-set 0"]);
  expect(right.log.filter((line) => line === served)).toHaveLength(2);
  expect(right.log.at(-1)).toBe(unrouting);

  const thrown = await played('["early"]', () => {
    throw new Error("the page is closed");
  });
  expect(thrown.found).toBe("Error: the page is closed");
  expect(thrown.log).toEqual([routed, "shot early-set 0", served, served, unrouting]);

  // No route for a check that does not play `early-set`.
  const other = await played('["order"]', () => screen(false));
  expect(other.log.filter((line) => line.includes("route"))).toEqual([]);
});

it("wrong steps order", async () => {
  const all = Object.keys(STEPS);
  const wrong = ["side", "length", "number", "above", "picture"].map((end) => `wrong-${end}`);
  expect(all.slice(all.indexOf("split-late") + 1, all.indexOf("owner-left"))).toEqual(wrong);
  expect(all.at(-1)).toBe("owner-scene");
  const { steps } = await checked({ density: 1, only: JSON.parse('["wrong"]') });
  expect(steps).toEqual(wrong);
});

it("unasked picture hint", async () => {
  // A page that never asks for `backdrop-late.png`.
  const { found } = await checked({ density: 1, only: ["early"] }, () => screen(false), false);
  expect(found).toEqual([
    {
      code: "CONFORMANCE:DRAWING",
      message: 'case "early": at step "early-set", the page did not ask for its picture',
      hint: "Ask for the picture of a backdrop that is in the view.",
    },
  ]);
});
