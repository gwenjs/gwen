/**
 * Whether a call can place an actor with a three-number `at`. A place the scan cannot read counts:
 * a flag wrongly off breaks the game in production only.
 */
import type { CallExpression, Node, Program } from "oxc-parser";
import { calledName, isUndefined, keyName, unwrapped, type Found } from "./scene-options.js";

/** The export of an actor module that places an actor. `declared.ts` follows it. */
export const PLACE_EXPORT = "placeActor";

export const PLACE_WHAT = "a place with a three-number `at`";

/** How a use the scan only doubts is said. */
export const PLACE_UNREAD = "a place the scan cannot read";

/** A function that places an actor, read by its name. Its place is its second argument. */
interface NamedCall {
  /** Read as `x.name()`: the bare name and the member as a value are no use. */
  readonly memberOnly?: true;
  /** The lone argument can be the place. */
  readonly lone?: true;
  /** A call with more arguments is not one. */
  readonly most?: number;
}

const NAMED_CALLS: ReadonlyMap<string, NamedCall> = new Map<string, NamedCall>([
  ["spawn", { lone: true }],
  ["acquire", { lone: true }],
  // `useChildren().add` takes two arguments, `set.add(x)` one. Destructured, its calls are bare.
  ["add", { memberOnly: true, most: 2 }],
]);

/** True when the text of a module can hold one of the named calls. */
export function mayPlace(code: string): boolean {
  return [...NAMED_CALLS.keys()].some((name) => code.includes(name));
}

export type PlaceRead = "sure" | "doubt" | "off";

/** A value that is no object and cannot become one with an `at`. */
function holdsNoAt(node: Node): boolean {
  return (
    node.type === "Literal" ||
    node.type === "TemplateLiteral" ||
    node.type === "ArrayExpression" ||
    node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression" ||
    isUndefined(node)
  );
}

/** The value of an `at`: only an array literal with no spread has a length the scan knows. */
function atRead(value: Node): PlaceRead {
  const at = unwrapped(value);
  if (at.type !== "ArrayExpression" || at.elements.length > 3) return "doubt";
  if (at.elements.some((element) => element?.type === "SpreadElement")) return "doubt";
  return at.elements.length === 3 ? "sure" : "off";
}

/** Reads the place of one call. With three elements in a lone argument, it can still be props. */
export function placeRead(call: CallExpression, { lone, most }: NamedCall = {}): PlaceRead {
  const args = call.arguments;
  if (args.some((argument) => argument.type === "SpreadElement")) return "doubt";
  if (most !== undefined && args.length > most) return "off";
  const second = args[1];
  const place = second ?? (lone === true ? args[0] : undefined);
  if (place === undefined) return "off";
  const value = unwrapped(place);
  if (holdsNoAt(value)) return "off";
  if (value.type !== "ObjectExpression") return "doubt";
  const reads = value.properties.map((property): PlaceRead => {
    if (property.type === "SpreadElement" || property.computed) return "doubt";
    return keyName(property) === "at" ? atRead(property.value) : "off";
  });
  if (reads.includes("sure")) return second === undefined ? "doubt" : "sure";
  return reads.includes("doubt") ? "doubt" : "off";
}

/** What `scan.ts` collects of a module. */
interface ModuleReads {
  readonly parents: ReadonlyMap<Node, Node>;
  /** Identifier nodes that read a value, by name. */
  readonly references: ReadonlyMap<string, readonly Node[]>;
  readonly members: readonly Node[];
  readonly patterns: readonly Node[];
}

/** A name of an import or export specifier: an identifier or a string. */
interface SpecName {
  readonly name?: string;
  readonly value?: unknown;
}

function specName(node: SpecName): string {
  if (typeof node.name === "string") return node.name;
  return typeof node.value === "string" ? node.value : "";
}

/** The uses of `spawn`, `acquire` and `add` in one module, as uses of `feature`. */
export function placeUses(program: Program, reads: ModuleReads, feature: string): Found[] {
  const found: Found[] = [];
  const use = (node: Node, doubt: boolean, how = ""): void => {
    found.push({ feature, at: node.start, what: `${PLACE_WHAT} (engine)${how}`, doubt });
  };
  /** The function goes under a name, or to code, whose calls are not read. */
  const lost = (node: Node): void => use(node, true, ": the function is used as a value");
  const reference = (node: Node, call: NamedCall): void => {
    // `(pool.spawn as F)(…)` is a call of `spawn`.
    let parent = reads.parents.get(node);
    while (parent !== undefined && unwrapped(parent) === node) parent = reads.parents.get(parent);
    if (parent?.type === "CallExpression" && unwrapped(parent.callee) === node) {
      const read = placeRead(parent, call);
      if (read === "sure") use(parent, false);
      else if (read === "doubt") use(parent, true, `: ${PLACE_UNREAD}`);
      return;
    }
    if (parent?.type === "AssignmentExpression" && parent.left === node) return;
    if (call.memberOnly !== true) lost(node);
  };

  for (const [name, call] of NAMED_CALLS) {
    if (call.memberOnly === true) continue;
    for (const node of reads.references.get(name) ?? []) reference(node, call);
  }
  for (const member of reads.members) {
    const call = NAMED_CALLS.get(calledName(member) ?? "");
    if (call !== undefined) reference(member, call);
  }
  // `const { spawn: make } = useActor(A)`: the calls of `make` are not read.
  for (const pattern of reads.patterns) {
    if (pattern.type !== "ObjectPattern") continue;
    for (const property of pattern.properties) {
      if (property.type !== "Property") continue;
      const name = keyName(property) ?? "";
      const call = NAMED_CALLS.get(name);
      if (call === undefined) continue;
      const { value } = property;
      const local = value.type === "AssignmentPattern" ? value.left : value;
      // A bare `add` is not read, even under its own name.
      if (call.memberOnly === true || local.type !== "Identifier" || local.name !== name) {
        lost(property);
      }
    }
  }
  /** `spawn as fire` in an import or an export: the calls of `fire` are not read. */
  const specifier = (spec: Node, from: SpecName, to: SpecName): void => {
    const name = specName(from);
    const call = NAMED_CALLS.get(name);
    if (call !== undefined && call.memberOnly !== true && specName(to) !== name) lost(spec);
  };
  for (const statement of program.body) {
    if (statement.type === "ImportDeclaration" && statement.importKind !== "type") {
      for (const spec of statement.specifiers) {
        if (spec.type === "ImportSpecifier") specifier(spec, spec.imported, spec.local);
      }
    } else if (statement.type === "ExportNamedDeclaration" && statement.exportKind !== "type") {
      for (const spec of statement.specifiers) specifier(spec, spec.local, spec.exported);
    }
  }
  return found;
}
