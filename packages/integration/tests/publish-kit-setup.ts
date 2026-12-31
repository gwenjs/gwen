/**
 * @file The kit of the page "Publish a kit" outside of the workspace: built by its own script,
 * packed, served by a registry of the test on `127.0.0.1`, and installed from it in a strict `pnpm`
 * game with a store and a cache of its own. Nothing here ever publishes to a registry.
 */
import { createHash } from "node:crypto";
import { cpSync, readdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import {
  buildPackage,
  folder,
  link,
  manifestOf,
  MODULES,
  pack,
  packFramework,
  run,
  STRICT,
  strictGame,
  write,
} from "./first-kit-setup.ts";

export { run };

const FIXTURE = fileURLToPath(new URL("./fixtures/publish-kit", import.meta.url));
const NAME = "@publish-kit/drops";
const TARBALL = "/drops-1.0.0.tgz";

/** A copy of the kit of the fixture, built by its own `build` script. */
export function builtDrops(): string {
  const dir = path.join(folder(), "drops");
  cpSync(path.join(FIXTURE, "kit"), dir, {
    recursive: true,
    filter: (file) => !["node_modules", "dist"].includes(path.basename(file)),
  });
  link(dir, ["core", "kit", "schema", "vite"]);
  symlinkSync(realpathSync(path.join(MODULES, "vite")), path.join(dir, "node_modules/vite"), "dir");
  buildPackage(dir);
  return dir;
}

/** A registry with the one package of `tarball`: its document and its file. */
async function registry(tarball: string, manifest: Record<string, unknown>) {
  const bytes = readFileSync(tarball);
  const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  const requests: string[] = [];
  let url = "";
  const server = createServer((request, response) => {
    const asked = request.url ?? "";
    requests.push(asked);
    if (asked === TARBALL) return void response.end(bytes);
    if (decodeURIComponent(asked) !== `/${NAME}`) return void response.writeHead(404).end();
    const dist = { integrity, tarball: `${url}${TARBALL.slice(1)}` };
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify({
        name: NAME,
        "dist-tags": { latest: "1.0.0" },
        versions: { "1.0.0": { ...manifest, dist } },
      }),
    );
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const address = server.address();
  if (typeof address !== "object" || address === null) throw new Error("no registry port");
  url = `http://127.0.0.1:${address.port}/`;
  const close = () => new Promise<void>((closed) => server.close(() => closed()));
  return { url, requests, close };
}

/** The game of the fixture, with `kit` installed from the registry of the test. */
export async function installedGame(kit: string) {
  const out = folder();
  const tarball = await pack(kit, path.join(out, "kit"));
  const wanted = ["app", "core", "kit", "schema", "vite"].map((name) => `@gwenjs/${name}`);
  const framework = await packFramework(wanted, path.join(out, "framework"));
  const served = await registry(tarball, manifestOf(kit));
  try {
    const root = strictGame(FIXTURE, framework, [NAME]);
    write(
      root,
      ".npmrc",
      `${STRICT}@publish-kit:registry=${served.url}
store-dir=${path.join(out, "store")}
cache-dir=${path.join(out, "cache")}
`,
    );
    const installed = await run(root, "pnpm", ["install"]);
    if (installed.status !== 0) throw new Error(installed.output);
    return { root, requests: served.requests };
  } finally {
    await served.close();
  }
}

/** A production `vite build` of the game: the code of its bundle. */
export async function bundleOf(root: string): Promise<string> {
  const built = await run(root, process.execPath, ["build.mjs"]);
  if (built.status !== 0) throw new Error(built.output);
  return readdirSync(path.join(root, "dist"), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(path.join(root, "dist", file), "utf8"))
    .join("\n");
}

/** What `play.mjs` of the game reads in the scene `scene`, run as `nodeEnv`. */
export async function play(
  root: string,
  scene: "rain" | "sky",
  nodeEnv: "development" | "production",
): Promise<{ readonly drops: number; readonly names: readonly string[] }> {
  const played = await run(root, process.execPath, ["play.mjs", scene], { NODE_ENV: nodeEnv });
  if (played.status !== 0) throw new Error(played.output);
  return JSON.parse(played.output.slice(played.output.indexOf('{"drops"')));
}

/** `module name` of every named import of a `@gwenjs/*` value in the files of `dir`. */
export function gwenImports(dir: string, extension: ".js" | ".ts"): string[] {
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(extension) && !file.endsWith(".d.ts"),
  );
  return files.flatMap((file) => {
    const text = readFileSync(path.join(dir, file), "utf8");
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
    return source.statements.flatMap((statement) => {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
        return [];
      }
      const module = statement.moduleSpecifier.text;
      const clause = statement.importClause;
      if (!module.startsWith("@gwenjs/") || clause === undefined) return [];
      if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return [];
      const named = clause.namedBindings;
      if (named === undefined || !ts.isNamedImports(named)) return [`${module} *`];
      return named.elements
        .filter((element) => !element.isTypeOnly)
        .map((element) => `${module} ${(element.propertyName ?? element.name).text}`);
    });
  });
}
