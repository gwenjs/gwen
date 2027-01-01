/**
 * The options of a scene given through a function of a package: a definer with `optionsAt`.
 * A call of the function is read as the options of `defineScene` are, any other use is a doubt.
 * The `defineScene` inside the package counts too, unless the end of the scan ties it (`tie.ts`).
 */
import type { Node, Program } from "oxc-parser";
import type { Rolldown } from "vite";
import { pathWithoutQuery } from "../pipeline/parse.js";
import type { GwenDefiner } from "../pipeline/types.js";
import type { ImportReference } from "./import-references.js";
import { specName } from "./reach.js";
import { calledName, doubts, sceneOptionUses, unwrapped } from "./scene-options.js";
import type { Found } from "./scene-options.js";
import type { Takes } from "./takes.js";

/** A definer that says where the options of its scene are: the type allows it for a scene only. */
export type SceneDefiner = GwenDefiner & { readonly optionsAt: number };

export const sceneDefiners = (definers: readonly GwenDefiner[]): SceneDefiner[] =>
  definers.filter((one): one is SceneDefiner => one.optionsAt !== undefined);

/** The file each definer's `from` resolves to. */
export type DefinerFiles = Map<SceneDefiner, string>;

/** What one module has to do with the definers. */
export interface ModuleDefiners {
  readonly takes: Takes;
  /** By source, the definers of the module it resolves to. `read`: its calls are read. */
  readonly sources: ReadonlyMap<string, readonly { definer: SceneDefiner; read: boolean }[]>;
}

/**
 * Only a source written as `from` is read, under another one the function is a doubt. `rewritten`:
 * the dev server writes every source, so each one that resolves to `from` is read.
 * `files` is given the file of each `from`: the end of the scan cannot resolve one.
 */
export async function definersIn(
  context: Rolldown.PluginContext,
  definers: readonly SceneDefiner[],
  id: string,
  takes: Takes,
  rewritten: boolean,
  files?: DefinerFiles,
): Promise<ModuleDefiners | undefined> {
  const fileOf = async (source: string, importer?: string): Promise<string | null> => {
    // A resolver that throws fails the build by itself, when the bundler asks it.
    const found = await context.resolve(source, importer).catch(() => null);
    return found && pathWithoutQuery(found.id);
  };
  const froms = await Promise.all(definers.map((one) => fileOf(one.from)));
  definers.forEach((one, index) => {
    const file = froms[index];
    if (file) files?.set(one, file);
  });
  const sources = new Map<string, { definer: SceneDefiner; read: boolean }[]>();
  for (const source of new Set([...takes.takes.map((take) => take.source), ...takes.stars])) {
    const file = await fileOf(source, id);
    const found = definers.flatMap((definer, index) => {
      const same = source === definer.from;
      const reached = same || (file !== null && file === froms[index]);
      return reached ? [{ definer, read: same || rewritten }] : [];
    });
    if (found.length > 0) sources.set(source, found);
  }
  return sources.size === 0 ? undefined : { takes, sources };
}

/** What the walk of the scan already knows of the module. */
interface Facts {
  readonly parents: ReadonlyMap<Node, Node>;
  readonly references: ReadonlyMap<string, readonly Node[]>;
}

/** A name this module imports: the function of a definer, or the namespace of its package. */
interface Held {
  readonly definer: SceneDefiner;
  readonly namespace: boolean;
}

/** The definer uses of one module. */
export function definerUses(
  program: Program,
  { takes, sources }: ModuleDefiners,
  facts: Facts,
  importAt: (start: number) => ImportReference,
): Found[] {
  const found: Found[] = [];
  const held = new Map<string, Held[]>();
  /** `passes`: given for a take of the function, which a tie can account for. See `via`. */
  const doubt = (start: number, definer: SceneDefiner, passes?: boolean): void => {
    const all = doubts({ start }, `\`${definer.call}\` used in a way the scan cannot read`);
    const via = passes === undefined ? undefined : { definer, passes };
    found.push(...(via ? all.map((one) => ({ ...one, via })) : all));
  };

  for (const { source, name, local, at } of takes.takes) {
    for (const { definer, read } of sources.get(source) ?? []) {
      if (name !== null && name !== definer.call) continue;
      if (read && local !== undefined) {
        held.set(local, [...(held.get(local) ?? []), { definer, namespace: name === null }]);
      } else doubt(at, definer, local === undefined);
    }
  }

  /** The node and its parent, above the wrappers that change no value. */
  const above = (node: Node): [Node, Node | undefined] => {
    const parent = facts.parents.get(node);
    return parent !== undefined && unwrapped(parent) !== parent ? above(parent) : [node, parent];
  };
  const reference = ({ definer, namespace }: Held, node: Node): void => {
    let [value, parent] = above(node);
    if (namespace) {
      const member = parent?.type === "MemberExpression" && parent.object === value;
      const name = member && parent !== undefined ? calledName(parent) : null;
      if (name !== null && name !== definer.call) return;
      [value, parent] = name === null || parent === undefined ? [value, undefined] : above(parent);
    }
    if (parent?.type === "CallExpression" && parent.callee === value) {
      found.push(...sceneOptionUses(parent, definer.optionsAt, definer.call));
    } else doubt(node.start, definer);
  };
  for (const [name, list] of held) {
    for (const node of facts.references.get(name) ?? []) {
      const means = importAt(node.start);
      if (means === "no") continue;
      const from = found.length;
      for (const one of list) reference(one, node);
      // The scan cannot decide what the name means: its uses count as a guess.
      if (means === "doubt") {
        found.push(...found.splice(from).map((use) => ({ ...use, doubt: true, guess: true })));
      }
    }
  }

  for (const statement of program.body) {
    if (statement.type === "ExportAllDeclaration" && statement.exported === null) {
      for (const { definer } of sources.get(statement.source.value) ?? []) {
        doubt(statement.start, definer, true);
      }
    } else if (statement.type === "ExportNamedDeclaration" && statement.source === null) {
      // An import of the function, exported again.
      for (const spec of statement.specifiers) {
        const list = held.get(specName(spec.local)) ?? [];
        for (const { definer } of list) doubt(spec.start, definer, true);
      }
    }
  }
  return found;
}
