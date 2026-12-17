import { GWEN_ERROR_NAMESPACES } from "@gwenjs/schema";
import ts from "typescript";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { readExtensionManifest } from "./extension-manifest.js";
import { resolveInstalledPackage } from "./installed-package.js";
import { indexJson, isRecord } from "./json.js";
import type { PackageContext } from "./package-context.js";
import {
  isStringLiteralLike,
  lineOf,
  listRuntimeFiles,
  listTestFiles,
  parseSource,
  readSourceText,
} from "./source-files.js";
import type { ConformanceFinding } from "./types.js";

/** A `gwen.errorPrefix`: upper case, digits and `_`, starting with a letter. */
const PREFIX_FORMAT = /^[A-Z][A-Z0-9_]*$/;
/** A code literal: `PREFIX:CODE`. */
const CODE_SHAPE = /^([A-Z][A-Z0-9_]*):[A-Z][A-Z0-9_]*$/;
/** The class of `new <X>Error(...)`: `X` is not empty, so `new Error(...)` does not match. */
const ERROR_CLASS = /.Error$/;

function packageName(manifest: unknown): string {
  if (isRecord(manifest) && typeof manifest.name === "string" && manifest.name.length > 0) {
    return manifest.name;
  }
  return "(unnamed package)";
}

/** The `gwen.errorPrefix` of a manifest: `present` is false when the key is absent. */
function readErrorPrefix(manifest: unknown): { present: boolean; value: unknown } {
  const gwen = isRecord(manifest) ? manifest.gwen : undefined;
  if (!isRecord(gwen) || !Object.hasOwn(gwen, "errorPrefix"))
    return { present: false, value: undefined };
  return { present: true, value: gwen.errorPrefix };
}

function finding(
  code: ConformanceFinding["code"],
  message: string,
  hint: string,
  file: string,
  line: number,
): ConformanceFinding {
  return { code, message, hint, file, line };
}

/** The class name of `new <class>(...)`, for `Foo` and for `ns.Foo`. */
function classNameOf(expression: ts.Expression): string | undefined {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return undefined;
}

interface CodeLiteral {
  readonly code: string;
  readonly prefix: string;
  readonly line: number;
  /** The first argument is the whole code of `new <X>Error(...)`, or the namespace of `featureDisabled(...)`. */
  readonly kind: "code" | "namespace";
}

/** The helper of `@gwenjs/kit` whose first argument is the namespace of the code it builds. */
const NAMESPACE_HELPER = "featureDisabled";

/**
 * Literals passed as the first argument of `new <X>Error(...)` (a code) and of
 * `featureDisabled(...)` (a namespace). A first argument that is not a string literal is not read.
 */
function codeLiterals(source: ts.SourceFile): CodeLiteral[] {
  const found: CodeLiteral[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && classNameOf(node.expression) === NAMESPACE_HELPER) {
      const first = node.arguments[0];
      if (first !== undefined && isStringLiteralLike(first)) {
        found.push({
          code: first.text,
          prefix: first.text,
          line: lineOf(source, first),
          kind: "namespace",
        });
      }
    }
    if (ts.isNewExpression(node)) {
      const name = classNameOf(node.expression);
      const first = node.arguments?.[0];
      if (name !== undefined && ERROR_CLASS.test(name) && first !== undefined) {
        const prefix = isStringLiteralLike(first) ? CODE_SHAPE.exec(first.text)?.[1] : undefined;
        if (isStringLiteralLike(first) && prefix !== undefined) {
          found.push({ code: first.text, prefix, line: lineOf(source, first), kind: "code" });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

async function literalFindings(
  context: PackageContext,
  pkg: string,
  prefix: string,
): Promise<ConformanceFinding[]> {
  const findings: ConformanceFinding[] = [];
  const testPaths = new Set((await listTestFiles(context.root)).map((file) => file.relative));
  const files = (await listRuntimeFiles(context.root)).filter(
    (file) => !testPaths.has(file.relative),
  );
  for (const file of files) {
    const text = await readSourceText(file);
    if (text === undefined) continue;
    for (const literal of codeLiterals(parseSource(file, text))) {
      if (literal.prefix === prefix) continue;
      findings.push(
        literal.kind === "namespace"
          ? finding(
              ConformanceErrorCodes.ERROR_PREFIX_FOREIGN,
              `${pkg} calls ${NAMESPACE_HELPER}("${literal.code}", ...), but its gwen.errorPrefix is "${prefix}"`,
              `Pass "${prefix}" as the namespace.`,
              file.relative,
              literal.line,
            )
          : finding(
              ConformanceErrorCodes.ERROR_PREFIX_FOREIGN,
              `${pkg} throws "${literal.code}", which has the prefix "${literal.prefix}", but its gwen.errorPrefix is "${prefix}"`,
              `Write the code as "${prefix}:<CODE>".`,
              file.relative,
              literal.line,
            ),
      );
    }
  }
  return findings;
}

/** Non-empty `gwen.errorPrefix` string of an installed manifest, or `undefined`. */
function installedErrorPrefix(manifest: unknown): string | undefined {
  const value = readErrorPrefix(manifest).value;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

async function manifestFindings(
  context: PackageContext,
  pkg: string,
  prefix: string,
  line: number,
): Promise<ConformanceFinding[]> {
  const findings: ConformanceFinding[] = [];
  const row = Object.hasOwn(GWEN_ERROR_NAMESPACES, prefix)
    ? GWEN_ERROR_NAMESPACES[prefix]
    : undefined;
  const owner = row === undefined ? undefined : `@gwenjs/${row.owner}`;
  if (owner !== undefined && owner !== pkg) {
    findings.push(
      finding(
        ConformanceErrorCodes.ERROR_PREFIX_FOREIGN,
        `gwen.errorPrefix "${prefix}" of ${pkg} is owned by ${owner}`,
        `Pick a gwen.errorPrefix of your own: "${prefix}" belongs to ${owner}.`,
        "package.json",
        line,
      ),
    );
  }
  for (const base of readExtensionManifest(context).bases) {
    const installed = await resolveInstalledPackage(context.root, base.name);
    if (installed.kind !== "found" || installedErrorPrefix(installed.manifest) !== prefix) continue;
    findings.push(
      finding(
        ConformanceErrorCodes.ERROR_PREFIX_FOREIGN,
        `gwen.errorPrefix "${prefix}" of ${pkg} is the errorPrefix of base "${base.name}"`,
        `Pick a gwen.errorPrefix other than the errorPrefix of "${base.name}".`,
        "package.json",
        line,
      ),
    );
  }
  return findings;
}

/**
 * Error prefix rules, run only when `gwen.errorPrefix` is set (`undefined` otherwise: the check is
 * absent from the report). The value must match `^[A-Z][A-Z0-9_]*$`, must not be the
 * `gwen.errorPrefix` of an installed base of `gwen.extends`, and must not be a prefix that
 * `GWEN_ERROR_NAMESPACES` gives to another package. A code literal of a non-test `src` file, the
 * first argument of `new <X>Error(...)`, whose prefix is not `gwen.errorPrefix` is a finding. So is
 * the string literal namespace, first argument of `featureDisabled(...)`, that is not
 * `gwen.errorPrefix`.
 */
export async function checkErrorPrefix(
  context: PackageContext,
): Promise<readonly ConformanceFinding[] | undefined> {
  const { present, value } = readErrorPrefix(context.manifest);
  if (!present) return undefined;
  const pkg = packageName(context.manifest);
  const line = indexJson(context.text).keyLine(["gwen", "errorPrefix"]) ?? 1;
  if (typeof value !== "string" || !PREFIX_FORMAT.test(value)) {
    return [
      finding(
        ConformanceErrorCodes.ERROR_PREFIX_INVALID,
        `gwen.errorPrefix of ${pkg} must be a string that matches ${PREFIX_FORMAT.source}, got ${JSON.stringify(value)}`,
        'Set gwen.errorPrefix to an upper-case name such as "TINT".',
        "package.json",
        line,
      ),
    ];
  }
  return [
    ...(await manifestFindings(context, pkg, value, line)),
    ...(await literalFindings(context, pkg, value)),
  ];
}
