/** The packages, the games and the log of the `VITE:PACKAGE_NOT_COMPILED` tests. */

import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { createLogger, type Logger } from "vite";
import { buildKit, writeTemp } from "./library-support.js";

export type Files = Readonly<Record<string, string>>;

const FROZEN = new URL("../../integration/tests/fixtures/publish-kit-frozen/", import.meta.url);

/** `count` systems with no name, as a bundler writes them without `gwenLibrary()`. */
export function systems(prefix: string, count: number): string {
  const names = Array.from({ length: count }, (_, index) => `${prefix}${index}`);
  return [
    `import { defineSystem } from "@gwenjs/core/system";`,
    ...names.map((name) => `var ${name} = defineSystem(() => {});`),
    `export { ${names.join(", ")} };`,
    "",
  ].join("\n");
}

export const RAW: Files = { "index.js": systems("Falling", 1) };

/** 300 systems in three files, and an entry that only re-exports them. */
export const MANY: Files = {
  "index.js": `export * from "./a.js";\nexport * from "./b.js";\nexport * from "./c.js";\n`,
  "a.js": systems("A", 100),
  "b.js": systems("B", 100),
  "c.js": systems("C", 100),
};

/** The files of the package `name`, in the folder `at` of a game. */
export function installed(name: string, files: Files, at = `node_modules/${name}`): Files {
  const manifest = JSON.stringify({
    name,
    version: "1.0.0",
    type: "module",
    exports: { ".": "./index.js" },
    peerDependencies: { "@gwenjs/core": "*" },
  });
  return Object.fromEntries(
    Object.entries({ "package.json": manifest, ...files }).map(([file, text]) => [
      `${at}/${file}`,
      text,
    ]),
  );
}

/** A module that imports each of `names` and keeps it. */
export function imports(names: readonly string[]): string {
  const bound = names.map((_, index) => `kit${index}`);
  return [
    ...names.map((name, index) => `import * as ${bound[index]} from "${name}";`),
    `globalThis.console.log(${bound.join(", ")});`,
    "",
  ].join("\n");
}

/** A game folder under this package. `links` name, by path from it, a folder of the game. */
export function game(files: Files, links: Files = {}): string {
  const root = writeTemp({
    "package.json": JSON.stringify({ name: "demo-game", private: true, type: "module" }),
    "gwen.config.ts": "export default {};\n",
    ...files,
  });
  for (const [link, target] of Object.entries(links)) {
    mkdirSync(dirname(join(root, link)), { recursive: true });
    symlinkSync(join(root, target), join(root, link), "dir");
  }
  return root;
}

export const COMPONENTS = `import { defineComponent, Types } from "@gwenjs/core";
var Height = defineComponent({ name: "quiet:height", schema: { y: Types.f32 } });
export { Height };
`;

/** A system named by hand, beside a dev check written by hand behind `guard`. */
function byHand(guard: string): Files {
  return {
    "index.js": `import { defineSystem } from "@gwenjs/core/system";
var checked = (value) => (${guard}) && value < 0 && console.warn(value);
var Falling = defineSystem("Falling", () => {});
export { Falling, checked };
`,
  };
}

/** Each kind of package the warning says nothing of. `linked-kit` is raw, outside `node_modules`. */
export async function quietPackages(): Promise<{
  readonly names: readonly string[];
  readonly files: Files;
  readonly links: Files;
}> {
  const frozen = (file: string): string => readFileSync(new URL(file, FROZEN), "utf8");
  const typeofGuard = `typeof __GWEN_DEV__ !== "undefined" ? __GWEN_DEV__ : globalThis.process?.env?.NODE_ENV !== "production"`;
  const files: Files = {
    ...installed("compiled-kit", { "index.js": (await buildKit()).code }),
    ...installed("frozen-kit", { "index.js": frozen("index.js") }),
    ...installed("typeof-kit", byHand(typeofGuard)),
    ...installed("bare-kit", byHand("__GWEN_DEV__")),
    ...installed("component-kit", { "index.js": COMPONENTS }),
    ...installed("@gwenjs/fixture-raw", RAW),
    ...installed("linked-kit", RAW, "linked/linked-kit"),
  };
  return {
    names: [
      "compiled-kit",
      "frozen-kit",
      "typeof-kit",
      "bare-kit",
      "component-kit",
      "@gwenjs/fixture-raw",
      "linked-kit",
    ],
    files,
    links: { "node_modules/linked-kit": "linked/linked-kit" },
  };
}

export interface Log {
  readonly customLogger: Logger;
  /** The warnings that hold the code. */
  said(): string[];
  /** The package each of them names, sorted. */
  packages(): string[];
}

export function capture(): Log {
  const warned: string[] = [];
  const customLogger = createLogger("silent");
  customLogger.warn = (message) => {
    warned.push(message);
  };
  const said = (): string[] =>
    warned.filter((message) => message.includes("VITE:PACKAGE_NOT_COMPILED"));
  return {
    customLogger,
    said,
    packages: () =>
      said()
        .map((message) => /The package "([^"]+)"/.exec(message)?.[1] ?? message)
        .sort(),
  };
}
