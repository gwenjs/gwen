/**
 * @file Links each contract entry (`#gwen/<entry>`) to the one module that implements it
 * (Node.js only). `implements` of a module and `contracts` of `gwen.config.ts` are data: no
 * `setup` runs to read them.
 */

import { formatReceived, type AnyGwenModule, type GwenConfigIssue } from "@gwenjs/schema";
import { isPlainRecord } from "./merge";

const OWNER = "@gwenjs/app";

/** The entries of core, `#gwen/<name>`. Core holds them: a module never links one. */
const CORE_ENTRIES: ReadonlySet<string> = new Set([
  "core",
  "bridge",
  "system",
  "actor",
  "scene",
  "tween",
  "zone",
  "store",
]);

/** An entry name that `contracts: { ... }` takes as a key without quotes. */
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** An entry two modules implement with no choice: what its import says. */
export interface ContractClash {
  /** The config file, `""` when the config has none. */
  readonly configFile: string;
  readonly issue: GwenConfigIssue;
}

interface Provider {
  readonly module: string;
  readonly file: string;
}

/** The modules that implement each entry, and an issue for each `implements` that is wrong. */
function providersOf(modules: readonly AnyGwenModule[], issues: GwenConfigIssue[]) {
  const providers = new Map<string, Provider[]>();
  for (const mod of modules) {
    // Typed, and still checked: a module of plain JavaScript gives any value.
    const declared: unknown = mod.implements;
    if (declared === undefined) continue;
    const module = mod.meta.name;
    const refuse = (path: string, expected: string, value: unknown): void => {
      issues.push({ path, expected, received: formatReceived(value), owner: module });
    };
    if (!isPlainRecord(declared)) {
      refuse(`${module}.implements`, "a record of entry name to file", declared);
      continue;
    }
    for (const [entry, file] of Object.entries(declared)) {
      if (typeof file !== "string" || file === "") {
        const expected = "a package specifier or a path from the project root";
        refuse(`${module}.implements.${entry}`, expected, file);
      } else if (!CORE_ENTRIES.has(entry)) {
        providers.set(entry, [...(providers.get(entry) ?? []), { module, file }]);
      }
    }
  }
  return providers;
}

/**
 * The file behind each contract entry. Two modules for one entry need a choice in `contracts`:
 * without one the entry has no file and the config has no issue. The entry is a clash, which only
 * its import reports.
 *
 * @param modules - Every module whose `setup` runs, each `meta.name` once.
 * @param contracts - The `contracts` key of the config: entry name to `meta.name`.
 * @param configFile - The config file, which the message of a clash names.
 * @returns `links`, entry name to file; `clashes`, entry name to clash; the issues of both keys.
 */
export function linkContracts(
  modules: readonly AnyGwenModule[],
  contracts: unknown,
  configFile = "",
) {
  const issues: GwenConfigIssue[] = [];
  const providers = providersOf(modules, issues);
  // The issues so far are the wrong `implements`: a choice they explain is not reported again.
  const wrong = new Set(issues.map((issue) => issue.path));
  const refuse = (path: string, expected: string, received: string): void => {
    issues.push({ path, expected, received, owner: OWNER });
  };
  if (contracts !== undefined && !isPlainRecord(contracts)) {
    refuse("contracts", "an object of entry name to module name", formatReceived(contracts));
  }
  const choices = new Map(Object.entries(isPlainRecord(contracts) ? contracts : {}));
  for (const [entry, choice] of choices) {
    const all = providers.get(entry) ?? [];
    if (choice === undefined || all.some((each) => each.module === choice)) continue;
    if (typeof choice === "string") {
      const declared = `${choice}.implements`;
      if (wrong.has(declared) || wrong.has(`${declared}.${entry}`)) continue;
    }
    const expected =
      all.length === 0
        ? `no choice: no listed module implements "#gwen/${entry}"`
        : `a module that implements "#gwen/${entry}": ${all.map((each) => `"${each.module}"`).join(", ")}`;
    refuse(`contracts.${entry}`, expected, formatReceived(choice));
  }
  const links = new Map<string, string>();
  const clashes = new Map<string, ContractClash>();
  for (const [entry, all] of providers) {
    const choice = choices.get(entry);
    const chosen = choice === undefined ? all : all.filter((each) => each.module === choice);
    const [first, second] = chosen;
    if (first !== undefined && second === undefined) links.set(entry, first.file);
    else if (choice === undefined) {
      const quoted = all.map((each) => `"${each.module}"`);
      const names = `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
      const key = IDENTIFIER.test(entry) ? entry : JSON.stringify(entry);
      const issue = {
        path: `contracts.${entry}`,
        expected: `one module, chosen in gwen.config.ts: contracts: { ${key}: "${first?.module}" }`,
        received: `${names}, which ${all.length > 2 ? "all" : "both"} implement "#gwen/${entry}"`,
        owner: OWNER,
      };
      clashes.set(entry, { configFile, issue });
    }
  }
  return { links, clashes, issues };
}
