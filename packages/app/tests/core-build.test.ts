import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { defineGwenModule, type GwenModule } from "@gwenjs/kit/module";
import { ENGINE_DEFAULTS } from "@gwenjs/schema";
import type { GwenConfigIssue } from "@gwenjs/schema";
import { GwenApp } from "../src/app.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { resolveGwenConfig } from "../src/config.js";
import type { ResolvedGwenConfig } from "../src/types.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

interface Declared {
  readonly name: string;
  /** Core build of `meta.coreBuild.id`; no declaration when omitted. */
  readonly build?: string;
}

interface Booted {
  readonly app: GwenApp;
  readonly config: ResolvedGwenConfig;
  readonly error: unknown;
  /** Names of the modules whose `setup` ran, in call order. */
  readonly ran: string[];
}

function moduleOf(entry: Declared, ran: string[]): GwenModule {
  const setup = (): void => {
    ran.push(entry.name);
  };
  if (entry.build === undefined) return defineGwenModule({ meta: { name: entry.name }, setup });
  return defineGwenModule({
    meta: { name: entry.name, coreBuild: { id: entry.build } },
    setup,
  });
}

function writeConfig(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), "gwen-core-build-"));
  dirs.push(dir);
  writeFileSync(join(dir, "gwen.config.ts"), source);
  return dir;
}

function configSource(entries: readonly Declared[], engine?: string): string {
  const names = JSON.stringify(entries.map((entry) => entry.name));
  const tail = engine === undefined ? "" : `, engine: ${engine}`;
  return `export default { modules: ${names}${tail} };\n`;
}

async function run(app: GwenApp, config: ResolvedGwenConfig, entries: readonly Declared[]) {
  const ran: string[] = [];
  const registry = new Map(entries.map((entry) => [entry.name, moduleOf(entry, ran)]));
  const open = async (name: string): Promise<GwenModule> => {
    const found = registry.get(name);
    if (found === undefined) throw new Error(`missing ${name}`);
    return found;
  };
  const error: unknown = await app.setupModules(config, open).then(
    () => undefined,
    (cause: unknown) => cause,
  );
  return { app, config, error, ran } satisfies Booted;
}

/** Real path: `resolveGwenConfig` on a written `gwen.config.ts`, then `setupModules`. */
async function boot(entries: readonly Declared[], engine?: string): Promise<Booted> {
  const config = await resolveGwenConfig(writeConfig(configSource(entries, engine)));
  return run(new GwenApp(), config, entries);
}

/** The `coreBuild` getter, read once. */
function readCoreBuild(app: GwenApp): { build: unknown; declarations: unknown } {
  const { build, declarations } = app.coreBuild;
  return { build, declarations };
}

function issuesOf(error: unknown): readonly GwenConfigIssue[] {
  return error instanceof GwenAppConfigError ? error.issues : [];
}

function codeOf(error: unknown): string | undefined {
  return error instanceof GwenAppConfigError ? error.code : undefined;
}

const A2D: Declared = { name: "local:a2d", build: "physics2d" };
const B3D: Declared = { name: "local:b3d", build: "physics3d" };

describe("core build picked from the modules", () => {
  it("one declared build sets coreBuild and engine.variant", async () => {
    for (const build of ["physics2d", "physics3d"]) {
      const entry: Declared = { name: "local:x", build };
      const booted = await boot([entry]);
      expect(booted.error).toBeUndefined();
      expect(readCoreBuild(booted.app)?.build).toBe(build);
      expect(readCoreBuild(booted.app)?.declarations).toEqual([{ module: "local:x", build }]);
      expect(booted.config.engine.variant).toBe(build);
    }
  });

  it("same build twice lists both in load order", async () => {
    const second: Declared = { name: "local:second", build: "physics2d" };
    const booted = await boot([A2D, second]);
    expect(booted.error).toBeUndefined();
    expect(readCoreBuild(booted.app)?.build).toBe("physics2d");
    expect(readCoreBuild(booted.app)?.declarations).toEqual([
      { module: "local:a2d", build: "physics2d" },
      { module: "local:second", build: "physics2d" },
    ]);
    expect(booted.ran).toEqual(["local:a2d", "local:second"]);
  });

  it("no declaration gives light and no declarations", async () => {
    const none = await boot([]);
    expect(readCoreBuild(none.app)).toEqual({ build: "light", declarations: [] });
    expect(none.config.engine.variant).toBe("light");
    const plain = await boot([{ name: "local:plain" }]);
    expect(plain.error).toBeUndefined();
    expect(readCoreBuild(plain.app)).toEqual({ build: "light", declarations: [] });
    expect(plain.config.engine.variant).toBe("light");
  });

  it("two builds are refused with APP:CONFIG_CONFLICT", async () => {
    const booted = await boot([A2D, B3D]);
    expect(codeOf(booted.error)).toBe("APP:CONFIG_CONFLICT");
    const issues = issuesOf(booted.error);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      path: "engine.variant",
      owner: "local:b3d",
      conflictsWith: "local:a2d",
    });
    expect(issues[0]?.expected).toContain("one core build");
    for (const part of ["local:a2d", "physics2d", "local:b3d", "physics3d"]) {
      expect(issues[0]?.received).toContain(part);
    }
    expect(booted.ran).toEqual([]);
  });

  it("three modules and an explicit equal variant still fail", async () => {
    const third: Declared = { name: "local:c3d", build: "physics3d" };
    const entries = [A2D, B3D, third];
    const owners = (error: unknown): string[] => issuesOf(error).map((issue) => issue.owner);
    const free = await boot(entries);
    expect(codeOf(free.error)).toBe("APP:CONFIG_CONFLICT");
    expect(owners(free.error)).toEqual(["local:b3d", "local:c3d"]);
    expect(issuesOf(free.error).map((issue) => issue.conflictsWith)).toEqual([
      "local:a2d",
      "local:a2d",
    ]);
    expect(issuesOf(free.error).map((issue) => issue.path)).toEqual([
      "engine.variant",
      "engine.variant",
    ]);
    expect(free.ran).toEqual([]);
    const first = await boot(entries, '{ variant: "physics2d" }');
    expect(codeOf(first.error)).toBe("APP:CONFIG_CONFLICT");
    expect(owners(first.error)).toEqual(["local:b3d", "local:c3d"]);
    const second = await boot(entries, '{ variant: "physics3d" }');
    expect(codeOf(second.error)).toBe("APP:CONFIG_CONFLICT");
    expect(owners(second.error)).toEqual(["local:b3d", "local:c3d", "@gwenjs/app"]);
    expect(issuesOf(second.error)[2]?.conflictsWith).toBe("local:a2d");
    expect(second.ran).toEqual([]);
  });

  it("explicit variant differing from the declared build conflicts", async () => {
    const booted = await boot([A2D], '{ variant: "physics3d" }');
    expect(codeOf(booted.error)).toBe("APP:CONFIG_CONFLICT");
    expect(issuesOf(booted.error)).toHaveLength(1);
    expect(issuesOf(booted.error)[0]).toMatchObject({
      path: "engine.variant",
      conflictsWith: "local:a2d",
    });
    expect(booted.ran).toEqual([]);
    const light = await boot([A2D], '{ variant: "light" }');
    expect(codeOf(light.error)).toBe("APP:CONFIG_CONFLICT");
    expect(issuesOf(light.error)[0]).toMatchObject({
      path: "engine.variant",
      conflictsWith: "local:a2d",
    });
    const same = await boot([A2D], '{ variant: "physics2d" }');
    expect(same.error).toBeUndefined();
    expect(readCoreBuild(same.app)?.build).toBe("physics2d");
  });

  it("a config that never went through resolveGwenConfig keeps the default light without a conflict", async () => {
    const config: ResolvedGwenConfig = {
      engine: { ...ENGINE_DEFAULTS, variant: "light" },
      logger: { minLevel: "warn" },
      modules: [A2D.name],
    };
    const booted = await run(new GwenApp(), config, [A2D]);
    expect(booted.error).toBeUndefined();
    expect(readCoreBuild(booted.app)?.build).toBe("physics2d");
    expect(config.engine.variant).toBe("physics2d");
  });

  it("explicit variant with no declaring module is kept", async () => {
    const booted = await boot([], '{ variant: "physics2d" }');
    expect(booted.error).toBeUndefined();
    expect(readCoreBuild(booted.app)).toEqual({ build: "physics2d", declarations: [] });
    expect(booted.config.engine.variant).toBe("physics2d");
  });

  it("resolveGwenConfig alone does not derive from names", async () => {
    // The config lives in a temp folder with no `@gwenjs/kit`: it imports `defineGwenModule` by URL.
    const kit = JSON.stringify(import.meta.resolve("@gwenjs/kit/module"));
    const listed = (name: string): string =>
      `defineGwenModule({ meta: { name: ${JSON.stringify(name)} }, setup() {} })`;
    const config = await resolveGwenConfig(
      writeConfig(
        `import { defineGwenModule } from ${kit};\nexport default { modules: [${listed("@gwenjs/physics2d")}, ${listed("@gwenjs/physics3d")}] };\n`,
      ),
    );
    expect(config.engine.variant).toBe("light");
  });

  it("app src imports nothing from core internal", () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
    const offenders = readdirSync(src)
      .filter((file) => file.endsWith(".ts"))
      .filter((file) => readFileSync(join(src, file), "utf8").includes("@gwenjs/core/internal"));
    expect(offenders).toEqual([]);
  });
});
