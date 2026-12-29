import { execFileSync } from "node:child_process";
import { chmod, mkdir, readdir, readFile, realpath, rm, symlink } from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { publint } from "publint";
import { formatMessage } from "publint/utils";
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
import { countingNpm, directoryOpener, npm12Pack, packInPlace } from "./helpers/npm.js";
import type { CountingNpm } from "./helpers/npm.js";

const openFixture = fixtureOpener();
const openDirectory = directoryOpener();

/** For a test that runs the check several times. */
const SEVERAL = { timeout: 3 * SLOW_TEST_MS };

const REFUSAL = "npm error Invalid package, must have name and version";

async function counting(pack?: string): Promise<CountingNpm> {
  return countingNpm(await openDirectory(), pack);
}

/** Real path of a copy of the clean fixture with `edit` applied to its manifest. */
async function openPackage(edit?: (manifest: FixtureManifest) => void): Promise<string> {
  const { root } = await openFixture();
  if (edit !== undefined) await editManifest(root, edit);
  return realpath(root);
}

function onlyDist(manifest: FixtureManifest): void {
  manifest.files = ["dist"];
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

/** The findings of the two tools that read the pack. */
function packFindings(report: ConformanceReport): [string, string][] {
  const codes: string[] = [ConformanceErrorCodes.PUBLINT, ConformanceErrorCodes.ATTW];
  return report.findings
    .filter((finding) => codes.includes(finding.code))
    .map((finding) => [finding.code, finding.message]);
}

function check(npm: CountingNpm, root: string): Promise<ConformanceReport> {
  return npm.use(() => checkPluginPackage({ root, profile: "package" }));
}

async function leftIn(tmp: string): Promise<string[]> {
  return (await readdir(tmp)).filter((entry) => entry !== "node-compile-cache");
}

describe("one npm pack per check", () => {
  it("packs once for both tools", SEVERAL, async () => {
    const refused: [string, string][] = [
      [ConformanceErrorCodes.PUBLINT, `publint failed: ${REFUSAL}`],
      [ConformanceErrorCodes.ATTW, `npm pack failed: ${REFUSAL}`],
    ];
    for (const [name, root, pack, expected] of [
      ["clean", await openPackage(), undefined, []],
      ["npm 12 report", await openPackage(), npm12Pack(), []],
      ["refused", await openNameless(), undefined, refused],
    ] as const) {
      const npm = await counting(pack);

      const report = await check(npm, root);

      expect([name, (await npm.runs()).length, packFindings(report)]).toEqual([name, 1, expected]);
    }
  });

  it("packs a temp copy", SEVERAL, async () => {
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

      const seen = (await npm.runs()).map((run) => [
        name,
        run.cwd === real,
        ["node_modules", ".git", "package.json", "dist"].filter((entry) =>
          run.entries.includes(entry),
        ),
      ]);
      expect(seen).toEqual([[name, false, ["package.json", "dist"]]]);
    }
  });

  it("packs in place for bundles or no files", SEVERAL, async () => {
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

  it("packs the files npm packs in place", SEVERAL, async () => {
    const variants: [string, () => Promise<string>][] = [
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

  it("leaves its temp dir empty", SEVERAL, async () => {
    const readOnly = await openPackage(onlyDist);
    await writeDeep(readOnly, "vendor/locked/data.txt", "data\n");
    await chmod(path.join(readOnly, "vendor/locked"), 0o555);
    try {
      for (const [name, root] of [
        ["packed", await openPackage(onlyDist)],
        ["read-only directory", readOnly],
        ["refused", await openNameless()],
      ] as const) {
        const npm = await counting();

        const left = await withPrivateTmpdir(async (tmp) => {
          await check(npm, root);
          return leftIn(tmp);
        });

        expect([name, (await npm.runs()).length, left]).toEqual([name, 1, []]);
      }
    } finally {
      await chmod(path.join(readOnly, "vendor/locked"), 0o755);
    }
  });

  it("keeps the publint findings", SEVERAL, async () => {
    const variants: [string, readonly string[], (root: string) => Promise<void>][] = [
      [
        "unpublished targets",
        ["./extra", "./legacy", "pkg.main", "pkg.types"],
        async (root) => {
          await editManifest(root, (manifest) => {
            manifest.files = ["dist"];
            manifestExports(manifest)["./extra"] = "./extra/index.js";
            manifestExports(manifest)["./legacy"] = "./extra/legacy.js";
            manifest.main = "./extra/main.js";
            manifest.types = "./extra/index.d.ts";
            manifest.imports = { "#extra": "./extra/index.js" };
          });
          await writeDeep(root, "extra/index.js", "export const extra = 1;\n");
          await writeDeep(root, "extra/index.d.ts", "export declare const extra: number;\n");
          await writeDeep(root, "extra/legacy.js", "module.exports = {};\n");
          await writeDeep(root, "extra/main.js", "export {};\n");
        },
      ],
      [
        ".d.ts beside a shipped .js",
        ["pkg.types"],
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
        ["./module"],
        async (root) => {
          await editManifest(root, (manifest) => {
            manifest.files = ["dist/*.js", "dist/*.d.ts"];
          });
          await writeSource(root, "dist/package.json", '{ "type": "commonjs" }\n');
        },
      ],
    ];
    for (const [name, mentions, prepare] of variants) {
      const root = await openPackage();
      await prepare(root);
      const inPlace = await publint({ pkgDir: root, strict: true, level: "error", pack: "npm" });
      const expected = inPlace.messages
        .map((message) => formatMessage(message, inPlace.pkg, { color: false }) ?? message.code)
        .sort();
      const npm = await counting();

      const report = await check(npm, root);

      const found = report.findings
        .filter((finding) => finding.code === ConformanceErrorCodes.PUBLINT)
        .map((finding) => finding.message)
        .sort();
      const unseen = mentions.filter((part) => !expected.some((text) => text.includes(part)));
      expect([name, unseen]).toEqual([name, []]);
      expect([name, (await npm.runs()).length, found]).toEqual([name, 1, expected]);
    }
  });

  it("accepts published paths of 100 bytes", async () => {
    const root = await openPackage(onlyDist);
    const paths: string[] = [];
    for (const length of [99, 100, 130]) {
      // `length` bytes with `package/`: two segments, as a tar header splits a long name.
      const rest = length - "package/dist//.js".length;
      const half = Math.floor(rest / 2);
      const file = `dist/${"a".repeat(half)}/${"b".repeat(rest - half)}.js`;
      paths.push(`package/${file}`);
      await writeDeep(root, file, "export {};\n");
      await writeDeep(root, file.replace(/js$/, "d.ts"), "export {};\n");
      await editManifest(root, (manifest) => {
        manifestExports(manifest)[`./long-${length}`] = `./${file}`;
      });
    }
    const npm = await counting();

    const report = await check(npm, root);

    expect(paths.map((file) => file.length)).toEqual([99, 100, 130]);
    expect([(await npm.runs()).length, packFindings(report)]).toEqual([1, []]);
  });

  it("packs in place when the copy fails", async () => {
    const root = await openPackage(onlyDist);
    await mkdir(path.join(root, "extra"));
    execFileSync("mkfifo", [path.join(root, "extra/pipe")]);
    const npm = await counting();

    const [report, left] = await withPrivateTmpdir(async (tmp) => [
      await check(npm, root),
      await leftIn(tmp),
    ]);
    await rm(path.join(root, "extra/pipe"));

    const cwds = (await npm.runs()).map((run) => run.cwd);
    expect([cwds, packFindings(report), left]).toEqual([[root], [], []]);
  });
});
