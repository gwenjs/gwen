import { execFileSync } from "node:child_process";
import { chmod, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { publint } from "publint";
import { formatMessage } from "publint/utils";
import { loadConfigFromFile } from "vite";
import { describe, expect, it } from "vitest";
import { checkPluginPackage, ConformanceErrorCodes } from "@gwenjs/plugin-conformance";
import type { ConformanceReport } from "@gwenjs/plugin-conformance";
import {
  editManifest,
  fixtureOpener,
  manifestExports,
  SLOW_TEST_MS,
  withPrivateTmpdir,
  writeDeep,
  writeManifestText,
  writeSource,
} from "./helpers/fixture.js";
import type { FixtureManifest } from "./helpers/fixture.js";
import { countingNpm, directoryOpener, JUNK_PACK, packInPlace, withEnv } from "./helpers/npm.js";
import type { CountingNpm } from "./helpers/npm.js";

const openFixture = fixtureOpener();
const openDirectory = directoryOpener();

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Each test runs the check several times. */
const SLOW = { timeout: 3 * SLOW_TEST_MS };

const UNTYPED_MODULE = [
  [ConformanceErrorCodes.ATTW, 'UntypedResolution at "./module" (node16-esm, bundler)'],
];

async function counting(pack?: string): Promise<CountingNpm> {
  return countingNpm(await openDirectory(), pack);
}

/** A copy of the clean fixture with `edit` applied to its manifest. */
async function openPackage(edit?: (manifest: FixtureManifest) => void): Promise<string> {
  const { root } = await openFixture();
  if (edit !== undefined) await editManifest(root, edit);
  return root;
}

async function openUntypedModule(): Promise<string> {
  const root = await openPackage((manifest) => {
    manifestExports(manifest)["./module"] = { import: "./dist/module.js" };
  });
  await rm(path.join(root, "dist/module.d.ts"));
  return root;
}

/** A package that `npm pack` refuses: it has no name. */
async function openNameless(): Promise<string> {
  const root = await openPackage();
  const manifest = {
    license: "MPL-2.0",
    sideEffects: false,
    exports: { ".": "./dist/index.js", "./module": "./dist/module.js" },
    gwen: { type: "plugin" },
  };
  await writeManifestText(root, `${JSON.stringify(manifest, null, 2)}\n`);
  return root;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function messages(report: ConformanceReport): [string, string][] {
  return report.findings.map((finding) => [finding.code, finding.message]);
}

function check(
  npm: CountingNpm,
  root: string,
  profile: "plugin" | "package" = "plugin",
): Promise<ConformanceReport> {
  return npm.use(() => checkPluginPackage({ root, profile }));
}

describe("one npm pack per check", () => {
  it("packs once per profile", SLOW, async () => {
    for (const profile of ["plugin", "package"] as const) {
      const root = await openPackage();
      const npm = await counting();

      const report = await check(npm, root, profile);

      expect([profile, (await npm.runs()).length, messages(report)]).toEqual([profile, 1, []]);
    }
  });

  it("packs a bare copy", SLOW, async () => {
    for (const [name, files, linked] of [
      ["files", ["dist"], false],
      ["empty files", [], false],
      ["linked root", ["dist"], true],
    ] as const) {
      const real = await openPackage((manifest) => {
        manifest.files = files;
      });
      await writeDeep(real, "node_modules/left/index.js", "export {};\n");
      await writeDeep(real, ".git/HEAD", "ref: refs/heads/main\n");
      let root = real;
      if (linked) {
        root = path.join(await openDirectory(), "link");
        await symlink(real, root);
      }
      const npm = await counting();

      await check(npm, root);

      const runs = await npm.runs();
      expect(
        runs.map((run) => [
          name,
          run.cwd === real,
          ["node_modules", ".git", "package.json", "dist"].filter((entry) =>
            run.entries.includes(entry),
          ),
        ]),
      ).toEqual([[name, false, ["package.json", "dist"]]]);
    }
  });

  it("packs once in place", SLOW, async () => {
    const variants: [string, (manifest: FixtureManifest) => void][] = [
      ["no files", () => {}],
      [
        "files that is not an array",
        (manifest) => {
          manifest.files = "dist";
        },
      ],
      [
        "bundleDependencies",
        (manifest) => {
          manifest.files = ["dist"];
          manifest.bundleDependencies = [];
        },
      ],
      [
        "bundledDependencies",
        (manifest) => {
          manifest.files = ["dist"];
          manifest.bundledDependencies = false;
        },
      ],
    ];
    for (const [name, edit] of variants) {
      const root = await openPackage(edit);
      const npm = await counting();

      await check(npm, root);

      expect([name, (await npm.runs()).map((run) => run.cwd)]).toEqual([name, [root]]);
    }
  });

  it("its one tarball equals in place", SLOW, async () => {
    const onlyDist = (manifest: FixtureManifest): void => {
      manifest.files = ["dist"];
    };
    const variants: [string, () => Promise<string>][] = [
      ["files", () => openPackage(onlyDist)],
      [
        "ignore file under a files entry",
        async () => {
          const root = await openPackage(onlyDist);
          await writeSource(root, "dist/skip.js", "export {};\n");
          await writeSource(root, "dist/.npmignore", "skip.js\n");
          return root;
        },
      ],
      [
        "ignore file without files",
        async () => {
          const root = await openPackage();
          await writeSource(root, ".npmignore", "src\n");
          return root;
        },
      ],
      [
        "bundled dependency",
        async () => {
          const root = await openPackage((manifest) => {
            manifest.files = ["dist"];
            manifest.dependencies = { inner: "1.0.0" };
            manifest.bundleDependencies = ["inner"];
          });
          await writeDeep(
            root,
            "node_modules/inner/package.json",
            '{ "name": "inner", "version": "1.0.0" }\n',
          );
          await writeDeep(root, "node_modules/inner/index.js", "module.exports = 1;\n");
          return root;
        },
      ],
      [
        "nested node_modules, symlink and executable file",
        async () => {
          const root = await openPackage(onlyDist);
          await writeDeep(root, "dist/node_modules/inner/index.js", "export {};\n");
          await symlink("index.js", path.join(root, "dist/link.js"));
          await chmod(path.join(root, "dist/module.js"), 0o755);
          return root;
        },
      ],
    ];
    for (const [name, open] of variants) {
      const root = await open();
      const npm = await counting();

      await check(npm, root);

      const runs = await npm.runs();
      const expected = gunzipSync(await readFile(await packInPlace(root, await openDirectory())));
      const tarball = runs[0]?.tarball;
      const same = tarball !== undefined && gunzipSync(await readFile(tarball)).equals(expected);
      expect([name, runs.length, same]).toEqual([name, 1, true]);
    }
  });

  it("packs once, leaves no temp", SLOW, async () => {
    const withFiles = (manifest: FixtureManifest): void => {
      manifest.files = ["dist"];
    };
    const readOnly = await openPackage(withFiles);
    await writeDeep(readOnly, "vendor/locked/data.txt", "data\n");
    await chmod(path.join(readOnly, "vendor/locked"), 0o555);
    const variants: [string, string, string | undefined][] = [
      ["success", await openPackage(withFiles), undefined],
      ["read-only directory", readOnly, undefined],
      ["npm refusal", await openNameless(), undefined],
      ["junk tarball", await openPackage(withFiles), JUNK_PACK],
    ];
    try {
      for (const [name, root, pack] of variants) {
        const npm = await counting(pack);

        const left = await withPrivateTmpdir(async (tmp) => {
          await check(npm, root);
          return (await readdir(tmp)).filter((entry) => entry !== "node-compile-cache");
        });

        expect([name, (await npm.runs()).length, left]).toEqual([name, 1, []]);
      }
    } finally {
      await chmod(path.join(readOnly, "vendor/locked"), 0o755);
    }
  });

  it("reports an unshipped file as in place, with one pack", SLOW, async () => {
    const variants: [string, (root: string) => Promise<void>][] = [
      [
        "ESM exports target",
        async (root) => {
          await editManifest(root, (manifest) => {
            manifest.files = ["dist"];
            manifestExports(manifest)["./extra"] = "./extra/index.js";
          });
          await writeDeep(root, "extra/index.js", "export const extra = 1;\n");
        },
      ],
      [
        "CJS exports target",
        async (root) => {
          await editManifest(root, (manifest) => {
            manifest.files = ["dist"];
            manifestExports(manifest)["./legacy"] = "./extra/legacy.js";
          });
          await writeDeep(root, "extra/legacy.js", "module.exports = {};\n");
        },
      ],
      [
        ".d.ts beside a shipped .js",
        async (root) => {
          await editManifest(root, (manifest) => {
            manifest.files = ["dist/*.js"];
            manifest.types = "./dist/index.d.ts";
            manifestExports(manifest)["./bare"] = "./dist/index.js";
          });
        },
      ],
      [
        "dist/package.json of type commonjs",
        async (root) => {
          await editManifest(root, (manifest) => {
            manifest.files = ["dist/*.js", "dist/*.d.ts"];
          });
          await writeSource(root, "dist/package.json", '{ "type": "commonjs" }\n');
        },
      ],
    ];
    for (const [name, prepare] of variants) {
      const root = await openPackage();
      await prepare(root);
      const inPlace = await publint({ pkgDir: root, strict: true, level: "error", pack: "npm" });
      const expected = inPlace.messages
        .map((message) => formatMessage(message, inPlace.pkg, { color: false }) ?? message.code)
        .sort();
      const npm = await counting();

      const report = await check(npm, root, "package");

      const found = report.findings
        .filter((finding) => finding.code === ConformanceErrorCodes.PUBLINT)
        .map((finding) => finding.message)
        .sort();
      expect(expected.length, name).toBeGreaterThan(0);
      expect([name, (await npm.runs()).length, found]).toEqual([name, 1, expected]);
    }
  });

  it("reports one refused pack twice", SLOW, async () => {
    const root = await openNameless();
    const npm = await counting();

    const report = await check(npm, root);

    expect([(await npm.runs()).length, messages(report)]).toEqual([
      1,
      [
        [
          ConformanceErrorCodes.PUBLINT,
          "publint failed: npm error Invalid package, must have name and version",
        ],
        [
          ConformanceErrorCodes.ATTW,
          "npm pack failed: npm error Invalid package, must have name and version",
        ],
      ],
    ]);
  });

  it("runs attw in process", SLOW, async () => {
    const root = await openUntypedModule();
    const dir = await openDirectory();
    const recorder = path.join(dir, "record.cjs");
    const log = path.join(dir, "argv.log");
    await writeFile(
      recorder,
      'require("node:fs").appendFileSync(process.env.ARGV_LOG, `${JSON.stringify(process.argv)}\\n`);\n',
    );

    const report = await withEnv("ARGV_LOG", log, () =>
      withEnv("NODE_OPTIONS", `${process.env.NODE_OPTIONS ?? ""} --require ${recorder}`, () =>
        checkPluginPackage({ root, profile: "plugin" }),
      ),
    );

    const children = (await readFile(log, "utf8")).split("\n").filter((line) => line.length > 0);
    expect(children.filter((line) => line.includes('"pack"')).length).toBeGreaterThan(0);
    expect(children.filter((line) => line.includes("arethetypeswrong"))).toEqual([]);
    expect(messages(report)).toEqual(UNTYPED_MODULE);
  });

  it("packs once per concurrent check", SLOW, async () => {
    const root = await openUntypedModule();
    const npm = await counting();

    const reports = await npm.use(() =>
      Promise.all([
        checkPluginPackage({ root, profile: "plugin" }),
        checkPluginPackage({ root, profile: "plugin" }),
      ]),
    );

    expect([(await npm.runs()).length, reports.map(messages)]).toEqual([
      2,
      [UNTYPED_MODULE, UNTYPED_MODULE],
    ]);
  });

  it("pins the attw core", async () => {
    const manifest: unknown = JSON.parse(
      await readFile(path.join(packageDir, "package.json"), "utf8"),
    );
    const dependencies =
      isRecord(manifest) && isRecord(manifest.dependencies) ? manifest.dependencies : {};
    const loaded = await loadConfigFromFile(
      { command: "build", mode: "production" },
      path.join(packageDir, "vite.config.ts"),
    );
    const external = loaded?.config.build?.rollupOptions?.external;

    expect([
      dependencies["@arethetypeswrong/core"],
      dependencies.publint,
      Array.isArray(external) && external.includes("@arethetypeswrong/core"),
    ]).toEqual(["0.18.5", "0.3.25", true]);
  });

  it("keeps both failure lines, with one pack", SLOW, async () => {
    const absent = await openPackage();
    const empty = await openDirectory();
    const junk = await openPackage();
    const npm = await counting(JUNK_PACK);

    const [noNpm, junkTarball] = await withPrivateTmpdir(async () => [
      await withEnv("PATH", empty, () => checkPluginPackage({ root: absent, profile: "plugin" })),
      await check(npm, junk),
    ]);

    expect(messages(noNpm)).toEqual([
      [ConformanceErrorCodes.PUBLINT, "publint failed: spawn npm ENOENT"],
      [ConformanceErrorCodes.ATTW, "npm pack failed: the command could not start (ENOENT)"],
    ]);
    expect([(await npm.runs()).length, messages(junkTarball)]).toEqual([
      1,
      [
        [ConformanceErrorCodes.PUBLINT, "publint failed: incorrect header check"],
        [
          ConformanceErrorCodes.ATTW,
          "attw failed: error while checking file: Cannot read properties of undefined (reading 'filename')",
        ],
      ],
    ]);
  });

  it("packs once in place when the copy fails", SLOW, async () => {
    const root = await openPackage((manifest) => {
      manifest.files = ["dist"];
    });
    await mkdir(path.join(root, "extra"));
    execFileSync("mkfifo", [path.join(root, "extra/pipe")]);
    const npm = await counting();

    const [report, left] = await withPrivateTmpdir(async (tmp) => [
      await check(npm, root),
      (await readdir(tmp)).filter((entry) => entry !== "node-compile-cache"),
    ]);

    const runs = await npm.runs();
    expect([runs.map((run) => [run.cwd, run.nested]), messages(report), left]).toEqual([
      [[root, []]],
      [],
      [],
    ]);
  });
});
