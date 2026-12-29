import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Result } from "publint";
import { formatMessage } from "publint/utils";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { indexJson, isRecord } from "./json.js";
import type { Pack, Run } from "./check-attw.js";
import type { PackageContext } from "./package-context.js";
import type { ConformanceFinding } from "./types.js";

/** The function of `publint/src/shared/core.js` the check calls. */
interface PublintCore {
  core(options: {
    pkgDir: string;
    vfs: unknown;
    level: "error";
    strict: boolean;
    _packedFiles: readonly string[];
  }): Promise<Result>;
}

/** The function of `publint/src/node/vfs-node.js` the check calls. */
interface PublintVfs {
  createNodeVfs(): unknown;
}

function isPublintCore(value: unknown): value is PublintCore {
  return isRecord(value) && typeof value.core === "function";
}

function isPublintVfs(value: unknown): value is PublintVfs {
  return isRecord(value) && typeof value.createNodeVfs === "function";
}

/**
 * The lint of publint on the files of a pack already made. publint exports no way to give it that
 * list, and its `pack: { tarball }` changes the findings, so its sources are loaded by file.
 */
async function lint(root: string, files: readonly string[]): Promise<Result | undefined> {
  const utils = pathToFileURL(createRequire(import.meta.url).resolve("publint/utils"));
  const shared: unknown = await import(/* @vite-ignore */ new URL("shared/core.js", utils).href);
  const node: unknown = await import(/* @vite-ignore */ new URL("node/vfs-node.js", utils).href);
  if (!isPublintCore(shared) || !isPublintVfs(node)) return undefined;
  return shared.core({
    pkgDir: root,
    vfs: node.createNodeVfs(),
    level: "error",
    strict: true,
    _packedFiles: files.map((file) => path.join(root, file)),
  });
}

function firstLine(text: string): string | undefined {
  return text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
}

/** Why npm packed nothing that publint can read: the first line of its stderr. */
function packReason(run: Run): string {
  if (run.spawnError !== undefined) return `spawn npm ${run.spawnError}`;
  if (run.code === 0) return "npm pack listed no file";
  return firstLine(run.stderr) ?? firstLine(run.stdout) ?? `exit code ${String(run.code)}`;
}

function failure(reason: string): ConformanceFinding {
  return {
    code: ConformanceErrorCodes.PUBLINT,
    message: `publint failed: ${reason}`,
    hint: "Run publint --strict in the package to see why.",
    file: "package.json",
    line: 1,
  };
}

/** `publint --strict`: every message of `publint` with warnings raised to errors. */
export async function checkPublint(
  context: PackageContext,
  packing: Promise<Pack>,
): Promise<readonly ConformanceFinding[]> {
  const index = indexJson(context.text);
  const { run, files } = await packing;
  if (files === undefined) return [failure(packReason(run))];
  let result: Result | undefined;
  try {
    result = await lint(context.root, files);
  } catch (error) {
    // publint throws when it cannot parse the package; that is a finding, not a crash.
    const text = error instanceof Error ? error.message : String(error);
    return [failure(firstLine(text) ?? text)];
  }
  if (result === undefined) return [failure("its core cannot be loaded")];
  const { pkg, messages } = result;
  return messages.map((message) => ({
    code: ConformanceErrorCodes.PUBLINT,
    message: formatMessage(message, pkg, { color: false }) ?? message.code,
    hint: "Fix the package.json field named in the message, then run publint --strict.",
    file: "package.json",
    line: index.keyLine(message.path) ?? index.valueLine(message.path) ?? 1,
  }));
}
