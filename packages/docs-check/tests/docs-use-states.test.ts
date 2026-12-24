/** @file `useStates()` in the actors page and the core API, EN and FR. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const LANGS = [
  {
    root: "docs",
    level: "####",
    heading: "## Several behaviours",
    listed: /^\*\*Exports.*`useStates`/m,
    rules: [
      "Only the current state updates",
      "(a `useTimer`, for example) ends at `exit`",
      "in `enter` or `exit` waits for the next update",
      "`go` to the current state does nothing",
      "`exit` also runs at the pool release and when the actor ends",
      "Each pool life starts in the first state, or in the one that `onReset` picks with `go`",
      "in the factory, `play()` it in `enter`, `reset()` it in `exit`",
    ],
  },
  {
    root: "docs/fr",
    level: "###",
    heading: "## Plusieurs comportements",
    listed: /^ {2}useStates,$/m,
    rules: [
      "Seul l'état courant est mis à jour",
      "(un `useTimer`, par exemple) s'arrête à `exit`",
      "dans `enter` ou `exit` attend la mise à jour suivante",
      "`go` vers l'état courant ne fait rien",
      "`exit` s'exécute aussi au retour dans le pool et à la fin de l'acteur",
      "Chaque vie dans le pool commence dans le premier état, ou dans celui que `onReset` choisit avec `go`",
      "dans la factory, `play()` dans `enter`, `reset()` dans `exit`",
    ],
  },
] as const;

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The text under `heading`, up to the next heading of its level or above. Empty when absent. */
function section(file: string, heading: string): string {
  const lines = read(file).split(/\r?\n/);
  const start = lines.indexOf(heading);
  if (start < 0) return "";
  const next = new RegExp(`^#{2,${heading.indexOf(" ")}} `);
  const end = lines.findIndex((line, index) => index > start && next.test(line));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

it("pages teach useStates", () => {
  const missing: string[] = [];
  const need = (ok: boolean, what: string): void => void (ok || missing.push(what));

  for (const { root, level, heading, listed, rules } of LANGS) {
    const actors = `${root}/essentials/actors.md`;
    const several = section(actors, heading);
    const enemy = extractFences(several, actors).filter((fence) =>
      ["useStates(", "patrol", "chase", ".go(", ".play()", ".reset()"].every((part) =>
        fence.code.includes(part),
      ),
    );
    need(
      enemy.length === 1 && enemy[0]?.tag === "check" && checkFences(enemy).length === 0,
      `${actors}: no checked enemy under "${heading}"`,
    );
    const prose = several.replace(/\s+/g, " ");
    for (const rule of rules) need(prose.includes(rule), `${actors}: no rule "${rule}"`);
    need(/^\| `useStates\(/m.test(read(actors)), `${actors}: no API summary row`);

    const api = `${root}/api/core.md`;
    const own = section(api, `${level} useStates()`);
    need(own.includes("= useStates;"), `${api}: no useStates() section`);
    need(
      read(api).indexOf(`\n${level} useSelf()`) < read(api).indexOf(`\n${level} useStates()`) &&
        read(api).indexOf(`\n${level} useStates()`) <
          read(api).indexOf(`\n${level} tryUseEntityId()`),
      `${api}: useStates() is not after useSelf()`,
    );
    need(listed.test(read(api)), `${api}: useStates is not in the export list`);
  }
  expect(missing).toEqual([]);
}, 120_000);
