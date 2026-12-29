// gwen:features — real Vite builds. A module rule compares one argument of its call with a value.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { build } from "../isolated-server.js";
import type { FeaturesOption } from "../../src/features/flags.js";
import type { ModuleFeatureInput } from "../../src/features/names.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";

/** A build that never ends is a failure: every test here gets this long. */
const TIMEOUT = 15_000;

const FLAG = "__GWEN_ASSET_IMAGE__";
/** A string only the code behind the flag holds. */
const MARKER = "IMAGE_DECODER_CODE";

const IMAGE: ModuleFeatureInput = {
  name: "assetImage",
  module: "@gwenjs/assets",
  required: false,
  flag: FLAG,
  uses: [{ call: "defineAsset", from: "@gwenjs/assets", argument: 0, value: "image" }],
  with: [],
  packages: [],
};

const MAIN = [
  `export { report } from "./engine/flags.js";`,
  `import { defineAsset } from "@gwenjs/assets";`,
  ``,
].join("\n");
const IMAGE_USE = `export const hero = () => defineAsset("image", "hero.png");\n`;
const AUDIO_USE = `export const hit = () => defineAsset("audio", "hit.ogg");\n`;
/** Line 3: the scan cannot read this first argument. */
const UNREAD_USE = "export const any = (kind) => defineAsset(`${kind}`, 'any.bin');\n";

let root = "";
let run = 0;
const write = (rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-argument-rule-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  write(
    "engine/flags.js",
    `export const report = () => ({ IMAGE: typeof ${FLAG} !== "undefined" ? ${FLAG} : true });\n`,
  );
  write(
    "node_modules/@gwenjs/assets/package.json",
    `{ "name": "@gwenjs/assets", "type": "module" }`,
  );
  write(
    "node_modules/@gwenjs/assets/index.js",
    [
      `export const defineAsset = (kind, url) => {`,
      `  if (typeof ${FLAG} !== "undefined" ? ${FLAG} : true) {`,
      `    if (kind === "image") return "${MARKER}:" + url;`,
      `  }`,
      `  return url;`,
      `};`,
      ``,
    ].join("\n"),
  );
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

interface Built {
  /** What the runtime reads. `undefined` when the build failed. */
  readonly report: unknown;
  readonly bundle: string;
  /** The notes and warnings of `gwen:features`. */
  readonly notes: string[];
  /** The message of a failed build, `""` when it passed. */
  readonly failure: string;
}

/** Builds `main.js` with the uses of `body` and the module entry. */
async function buildOf(
  body: string,
  entry: ModuleFeatureInput = IMAGE,
  features: FeaturesOption = {},
): Promise<Built> {
  write("main.js", `${MAIN}${body}`);
  run += 1;
  const outDir = path.join(root, `dist-${run}`);
  const notes: string[] = [];
  const failure = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [
      gwenFeaturesPlugin(
        () => features,
        undefined,
        () => [entry],
      ),
    ],
    build: {
      outDir,
      minify: false,
      lib: { entry: path.join(root, "main.js"), formats: ["es"], fileName: "out" },
      rollupOptions: {
        onLog(_level, log) {
          if (log.message.includes("[gwen:features]")) notes.push(log.message);
        },
      },
    },
  }).then(
    () => "",
    (error: unknown) => String(error),
  );
  if (failure !== "") return { report: undefined, bundle: "", notes, failure };
  const file = path.join(outDir, "out.js");
  const loaded: unknown = await import(pathToFileURL(file).href);
  const report =
    typeof loaded === "object" && loaded !== null && "report" in loaded
      ? typeof loaded.report === "function" && loaded.report()
      : undefined;
  return { report, bundle: fs.readFileSync(file, "utf8"), notes, failure };
}

describe("gwen:features — a rule on one argument in a build", { timeout: TIMEOUT }, () => {
  it("an argument rule turns the flag on in a build", async () => {
    const built = await buildOf(IMAGE_USE);
    expect(built.failure).toBe("");
    expect(built.report).toEqual({ IMAGE: true });
    expect(built.bundle).toContain(MARKER);
    // A sure use: no note.
    expect(built.notes).toEqual([]);
  });

  it("another value leaves the code out", async () => {
    const other = await buildOf(AUDIO_USE);
    expect(other.failure).toBe("");
    expect(other.report).toEqual({ IMAGE: false });
    expect(other.bundle).not.toContain(MARKER);
    // The control: with the value of the rule, the same marker is in the bundle.
    const image = await buildOf(`${AUDIO_USE}${IMAGE_USE}`);
    expect(image.report).toEqual({ IMAGE: true });
    expect(image.bundle).toContain(MARKER);
  });

  it("an unread argument turns the flag on", async () => {
    const built = await buildOf(UNREAD_USE);
    expect(built.failure).toBe("");
    expect(built.report).toEqual({ IMAGE: true });
    expect(built.bundle).toContain(MARKER);
    expect(built.notes).toHaveLength(1);
    expect(built.notes[0]).toContain('`defineAsset("image")` of @gwenjs/assets');
  });

  it("under false a sure use fails and a doubt warns", async () => {
    const off: [ModuleFeatureInput, FeaturesOption][] = [
      [IMAGE, { assetImage: false }],
      [{ ...IMAGE, off: true }, {}],
    ];
    for (const [entry, features] of off) {
      const sure = await buildOf(IMAGE_USE, entry, features);
      expect(sure.failure).toContain('uses `defineAsset("image")` of @gwenjs/assets');
      expect(sure.failure).toContain("assetImage");
      expect(sure.failure).toContain("VITE:FEATURE_OFF");
      const doubt = await buildOf(UNREAD_USE, entry, features);
      expect(doubt.failure).toBe("");
      expect(doubt.report).toEqual({ IMAGE: false });
      expect(doubt.notes).toHaveLength(1);
      expect(doubt.notes[0]).toContain('"assetImage" is false');
      expect(doubt.notes[0]).toContain('`defineAsset("image")` of @gwenjs/assets');
    }
  });
});
