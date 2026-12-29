import { spawn } from "node:child_process";
import { mkdtemp, open, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { indexJson, isRecord } from "./json.js";
import { packDirectory, removeFolder } from "./pack-directory.js";
import type { PackageContext } from "./package-context.js";
import type { ConformanceFinding } from "./types.js";

const PROBLEMS_URL =
  "https://github.com/arethetypeswrong/arethetypeswrong.github.io/blob/main/docs/problems";
/** Resolutions the `esm-only` profile ignores. */
const IGNORED_RESOLUTIONS: readonly string[] = ["node10", "node16-cjs"];

export interface Run {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** Why the process could not start (`ENOENT` when the command is absent), if it did not. */
  readonly spawnError: string | undefined;
}

/** The functions of `@arethetypeswrong/core` the check calls. */
interface AttwCore {
  createPackageFromTarballData(tarball: Uint8Array): unknown;
  checkPackage(pkg: unknown): Promise<unknown>;
}

function isAttwCore(value: unknown): value is AttwCore {
  return (
    isRecord(value) &&
    typeof value.createPackageFromTarballData === "function" &&
    typeof value.checkPackage === "function"
  );
}

/**
 * Loads the built entry of the attw core by its file: a bare import follows the `development`
 * export condition to the TypeScript sources the package also ships.
 */
async function loadAttwCore(): Promise<AttwCore | undefined> {
  const manifest = createRequire(import.meta.url).resolve("@arethetypeswrong/core/package.json");
  const entry = new URL("dist/index.js", pathToFileURL(manifest)).href;
  const loaded: unknown = await import(/* @vite-ignore */ entry);
  return isAttwCore(loaded) ? loaded : undefined;
}

/**
 * Runs a command with its stdout in the file `name` of `scratch`, not in a pipe, which drops what
 * is still buffered when a process exits (macOS cuts stdout at 64 KiB).
 */
async function run(
  file: string,
  args: readonly string[],
  cwd: string,
  scratch: string,
  name: string,
): Promise<Run> {
  const stdoutPath = path.join(scratch, name);
  const handle = await open(stdoutPath, "w");
  try {
    const ended = await new Promise<Omit<Run, "stdout">>((resolve) => {
      const child = spawn(file, [...args], { cwd, stdio: ["ignore", handle.fd, "pipe"] });
      let stderr = "";
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.on("error", (error: NodeJS.ErrnoException) => {
        resolve({ code: null, stderr, spawnError: error.code ?? error.message });
      });
      child.on("close", (code) => {
        resolve({ code, stderr, spawnError: undefined });
      });
    });
    return { ...ended, stdout: await readFile(stdoutPath, "utf8") };
  } finally {
    await handle.close();
  }
}

function attwFinding(
  message: string,
  hint: string,
  context: PackageContext,
  entrypoint?: string,
): ConformanceFinding {
  const index = indexJson(context.text);
  const keyPath = entrypoint === undefined ? ["exports"] : ["exports", entrypoint];
  return {
    code: ConformanceErrorCodes.ATTW,
    message,
    hint,
    file: "package.json",
    line: index.keyLine(keyPath) ?? 1,
  };
}

/**
 * The first line of the output that explains a failure; when it ends with `:`, the next line
 * follows it.
 */
function reason(output: Run): string {
  const lines = (output.stderr.trim() || output.stdout.trim())
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const [first = "", next] = lines;
  const text = first.endsWith(":") && next !== undefined ? `${first} ${next}` : first;
  if (text.length > 0) return text;
  return output.spawnError === undefined
    ? `exit code ${String(output.code)}`
    : `the command could not start (${output.spawnError})`;
}

/** The one `npm pack` of a check, read before its temp folder is removed. */
export interface Pack {
  readonly run: Run;
  /** Paths of the packed files from the package root; `undefined` when npm lists none. */
  readonly files: readonly string[] | undefined;
  /** The tarball, or why it cannot be read; `undefined` when npm made none. */
  readonly tarball: { readonly data: Uint8Array } | { readonly error: unknown } | undefined;
}

/** `npm pack --ignore-scripts` of the package, with the `npm` of the `PATH`. */
export async function packPackage(context: PackageContext): Promise<Pack> {
  const scratch = await mkdtemp(path.join(tmpdir(), "gwen-conformance-attw-"));
  try {
    const packed = await run(
      "npm",
      ["pack", "--ignore-scripts", "--json", "--pack-destination", scratch],
      await packDirectory(context, scratch),
      scratch,
      "pack.json",
    );
    const { filename, files } = packed.code === 0 ? reportOf(packed.stdout) : {};
    const tarball =
      filename === undefined
        ? undefined
        : await readFile(path.join(scratch, filename)).then(
            (data) => ({ data: new Uint8Array(data) }),
            (error: unknown) => ({ error }),
          );
    return { run: packed, files, tarball };
  } finally {
    await removeFolder(scratch);
  }
}

/**
 * `attw --pack --profile esm-only` on the tarball `npm pack` made of the package, run by the attw
 * core in this process. The import of the core does not wait for the pack.
 */
export async function checkAttw(
  context: PackageContext,
  packing: Promise<Pack>,
): Promise<readonly ConformanceFinding[]> {
  const [{ run: packed, tarball }, core] = await Promise.all([packing, loadAttwCore()]);
  if (tarball === undefined) {
    return [attwFinding(`npm pack failed: ${reason(packed)}`, "Make npm pack succeed.", context)];
  }
  let analysis: unknown;
  try {
    if ("error" in tarball) throw tarball.error;
    analysis = await core?.checkPackage(core.createPackageFromTarballData(tarball.data));
  } catch (error) {
    return [
      attwFinding(`attw failed: ${checkFailure(error)}`, "Run attw --pack locally.", context),
    ];
  }
  return problemsOf(analysis, context);
}

/** The reason of a failed check, as the attw command words it. */
function checkFailure(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : "";
  return `error while checking file: ${message.split("\n")[0] ?? ""}`.trim();
}

/** The tarball name and the file list of `npm pack --json`: an array, or an object from npm 12. */
function reportOf(stdout: string): { filename?: string | undefined; files?: string[] | undefined } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return {};
  }
  const entries: unknown[] = isRecord(parsed) ? Object.values(parsed) : [];
  const first: unknown = Array.isArray(parsed) ? parsed[0] : entries[0];
  if (!isRecord(first)) return {};
  const listed: unknown[] | undefined = Array.isArray(first.files) ? first.files : undefined;
  return {
    filename: typeof first.filename === "string" ? first.filename : undefined,
    files: listed?.flatMap((file) =>
      isRecord(file) && typeof file.path === "string" ? [file.path] : [],
    ),
  };
}

/** What a problem is about: an entry point, or the file that attw names. */
function subjectOf(problem: Record<string, unknown>): string | undefined {
  if (typeof problem.entrypoint === "string") return `at ${JSON.stringify(problem.entrypoint)}`;
  const file = [problem.typesFileName, problem.implementationFileName, problem.fileName].find(
    (name) => typeof name === "string",
  );
  return typeof file === "string" ? `in ${JSON.stringify(withoutPackagePrefix(file))}` : undefined;
}

/** `/node_modules/<name>/dist/a.js` -> `dist/a.js`: attw names files inside its virtual install. */
function withoutPackagePrefix(file: string): string {
  return file.replace(/^\/node_modules\/(?:@[^/]+\/)?[^/]+\//, "");
}

function problemsOf(analysis: unknown, context: PackageContext): ConformanceFinding[] {
  if (isRecord(analysis) && !analysis.types) {
    return [attwFinding("the package ships no TypeScript types", "Ship .d.ts files.", context)];
  }
  if (!isRecord(analysis) || !Array.isArray(analysis.problems)) {
    return [attwFinding("attw printed an unexpected report", "Run attw --pack locally.", context)];
  }
  const groups = new Map<
    string,
    { kind: string; subject: string; entrypoint: string | undefined; resolutions: string[] }
  >();
  const problems: unknown[] = analysis.problems;
  for (const problem of problems) {
    if (!isRecord(problem)) continue;
    const { kind, entrypoint, resolutionKind } = problem;
    if (typeof kind !== "string") continue;
    if (typeof resolutionKind === "string" && IGNORED_RESOLUTIONS.includes(resolutionKind))
      continue;
    const subject = subjectOf(problem) ?? "in the package";
    const key = `${kind} ${subject}`;
    const group = groups.get(key) ?? {
      kind,
      subject,
      entrypoint: typeof entrypoint === "string" ? entrypoint : undefined,
      resolutions: [],
    };
    if (typeof resolutionKind === "string") group.resolutions.push(resolutionKind);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const where = group.resolutions.length > 0 ? ` (${group.resolutions.join(", ")})` : "";
    return attwFinding(
      `${group.kind} ${group.subject}${where}`,
      `See ${PROBLEMS_URL}/${group.kind}.md`,
      context,
      group.entrypoint,
    );
  });
}
