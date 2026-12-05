import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("actor pool page — an actor with no component", () => {
  it.each([
    {
      file: "docs/advanced/actor-pool.md",
      dev: "A dev build logs",
      link: "/api/errors#core-actor-pool-no-component",
      once: "once per pool",
    },
    {
      file: "docs/fr/advanced/actor-pool.md",
      dev: "Un build dev journalise",
      link: "/fr/api/errors#core-actor-pool-no-component",
      once: "une fois par pool",
    },
  ])(
    "$file says a dev build logs CORE:ACTOR_POOL_NO_COMPONENT once per pool",
    ({ file, dev, link, once }) => {
      const page = readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
      expect(page).toContain(`${dev} [\`CORE:ACTOR_POOL_NO_COMPONENT\`](${link}) ${once}`);
    },
  );
});
