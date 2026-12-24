/** @file `useSelf()` in the actor pool page, the actors page, the core API and its TSDoc. */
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
    release: "## Releasing from Within the Actor",
    gone: "## Passing the Pool to Actors via Props",
    lifecycle: "## Release or end itself",
    timer: "use `useTimer`, which the release cancels",
    listed: /^\*\*Exports.*`useSelf`/m,
  },
  {
    root: "docs/fr",
    level: "###",
    release: "## Se relâcher soi-même depuis l'acteur",
    gone: "## Passer le pool aux acteurs via les props",
    lifecycle: "## Se libérer ou se terminer",
    timer: "utilisez `useTimer`, que la libération annule",
    listed: /^ {2}useSelf,$/m,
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

/** The `ts` fences of `text` that hold every part. */
function fencesWith(text: string, file: string, parts: readonly string[]) {
  return extractFences(text, file).filter(
    (fence) => fence.language === "ts" && parts.every((part) => fence.code.includes(part)),
  );
}

it("pages teach useSelf", () => {
  const missing: string[] = [];
  const need = (ok: boolean, what: string): void => void (ok || missing.push(what));

  for (const { root, level, release, gone, lifecycle, timer, listed } of LANGS) {
    const pool = `${root}/advanced/actor-pool.md`;
    const self = section(pool, release);
    const selfFences = fencesWith(self, pool, ["useSelf()", ".release()"]);
    need(!read(pool).includes(gone), `${pool}: "${gone}" is still there`);
    need(!read(pool).includes("props.pool"), `${pool}: props.pool is still there`);
    need(selfFences.length === 1, `${pool}: no self-release fence with useSelf()`);
    const prose = self.replace(/\s+/g, " ");
    need(prose.includes("`setTimeout`") && prose.includes(timer), `${pool}: no setTimeout limit`);
    // One fence where the scene and the factory of the shooter both ask for the pool.
    const both = fencesWith(read(pool), pool, ["useActorPool(BulletPool)", "defineActor("]).filter(
      (fence) => fence.code.split("useActorPool(BulletPool)").length === 3,
    );
    need(both.length === 1, `${pool}: no fence with useActorPool(BulletPool) in scene and factory`);
    need(checkFences([...both, ...selfFences]).length === 0, `${pool}: a fence does not compile`);

    const actors = `${root}/essentials/actors.md`;
    need(
      fencesWith(section(actors, lifecycle), actors, ["useSelf()"]).length > 0,
      `${actors}: no useSelf() fence under "${lifecycle}"`,
    );
    need(/^\| `useSelf\(\)` +\|/m.test(read(actors)), `${actors}: no API summary row`);

    const api = `${root}/api/core.md`;
    need(
      section(api, `${level} useSelf()`).includes("release(): void"),
      `${api}: no useSelf() section`,
    );
    need(
      read(api).indexOf(`\n${level} useEntityId(composable?)`) <
        read(api).indexOf(`\n${level} useSelf()`),
      `${api}: useSelf() is not after useEntityId`,
    );
    need(listed.test(read(api)), `${api}: useSelf is not in the export list`);
  }

  const source = read("packages/core/src/actor/runtime/use-self.ts");
  need(source.includes("`setTimeout`"), "use-self.ts: the TSDoc does not say the setTimeout limit");
  need(!source.includes("@internal"), "use-self.ts: still @internal");
  expect(missing).toEqual([]);
});
