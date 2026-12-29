import { realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { linkPackage, PACKAGE_NAME, withProbe } from "./check-probe.js";
import type { Probe } from "./check-probe.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { resolveInstalledPackage } from "./installed-package.js";
import { indexJson, isRecord } from "./json.js";
import type { PackageContext } from "./package-context.js";
import type { ConformanceFinding } from "./types.js";

/** What a kit has beside the plugin. They come from this check when the package installs none. */
const KIT_PACKAGES: readonly string[] = ["@gwenjs/kit", "@gwenjs/schema"];

/** How a declaration diagnostic names the type: TS2883, then TS4023 and its family. */
const TYPE_NAMES: readonly RegExp[] = [
  /without a reference to '([^']+)' from/,
  /using (?:private )?name '([^']+)'/,
];

/** Make the probe the project of a kit: it installs the plugin and its peers, and lists them. */
async function installPeers(probe: Probe, manifest: unknown): Promise<void> {
  const peers =
    isRecord(manifest) && isRecord(manifest.peerDependencies) ? manifest.peerDependencies : {};
  const here = path.dirname(fileURLToPath(import.meta.url));
  const listed = [probe.name];
  for (const name of new Set([...KIT_PACKAGES, ...Object.keys(peers)])) {
    if (name === probe.name || !PACKAGE_NAME.test(name)) continue;
    let installed = await resolveInstalledPackage(probe.root, name);
    if (installed.kind !== "found" && KIT_PACKAGES.includes(name)) {
      installed = await resolveInstalledPackage(here, name);
    }
    if (installed.kind === "found") {
      await linkPackage(probe, name, await realpath(installed.directory));
      listed.push(name);
    }
  }
  // TypeScript names a type of a linked package only when the `package.json` lists it.
  const dependencies = Object.fromEntries(listed.map((name) => [name, "*"]));
  await writeFile(path.join(probe.dir, "package.json"), JSON.stringify({ dependencies }));
}

/** The declaration diagnostics of a module file that returns a call of `specifier`. */
async function callDiagnostics(probe: Probe, specifier: string): Promise<readonly ts.Diagnostic[]> {
  const file = path.join(probe.dir, "kit.mts");
  await writeFile(
    file,
    [
      'import "@gwenjs/kit/module";',
      `import plugin from ${JSON.stringify(specifier)};`,
      "export const make = (options: NonNullable<Parameters<typeof plugin>[0]>) => plugin(options);",
      "",
    ].join("\n"),
  );
  const program = ts.createProgram({
    rootNames: [file],
    options: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true,
      declaration: true,
      emitDeclarationOnly: true,
      skipLibCheck: true,
      types: [],
    },
  });
  // Only the declaration emit: whether a module with no option accepts this call does not matter.
  return program.emit(program.getSourceFile(file), () => {}, undefined, true).diagnostics;
}

function messageOf(diagnostic: ts.Diagnostic, specifier: string, probe: Probe): string {
  const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
  const name = TYPE_NAMES.map((pattern) => pattern.exec(text)?.[1]).find(
    (found) => found !== undefined,
  );
  const code = `TS${diagnostic.code}`;
  return name === undefined
    ? `a module file cannot name the type of the call of "${specifier}" (${code}): ${text.replaceAll(probe.dir, ".")}`
    : `"${specifier}" does not export the type "${name}", so a module file that returns its call cannot name it (${code})`;
}

/**
 * A module file that imports the built `./module` and returns a call of it, options included,
 * emits its declarations: a kit does this.
 */
export async function checkModuleTypes(
  context: PackageContext,
): Promise<readonly ConformanceFinding[]> {
  const line = indexJson(context.text).keyLine(["exports", "./module"]) ?? 1;
  return withProbe(context, async (probe) => {
    await installPeers(probe, context.manifest);
    const specifier = `${probe.name}/module`;
    const diagnostics = await callDiagnostics(probe, specifier);
    const messages = new Set(
      diagnostics.map((diagnostic) => messageOf(diagnostic, specifier, probe)),
    );
    return [...messages].map((message) => ({
      code: ConformanceErrorCodes.MODULE_TYPES,
      message,
      hint: "Export the type from the ./module entry of the package.",
      file: "package.json",
      line,
    }));
  });
}
