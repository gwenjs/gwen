/**
 * A built kit with functions of its own (#2068): `dist/index.js` re-exports from other files, as a
 * published package does. Text only, so the browser tests read it too.
 */

/** What the module of the kit declares. Its `defineLevel` passes no option to `defineScene`. */
export const KIT_DEFINERS = [
  { call: "defineLevel", from: "acme-kit", makes: "scene", optionsAt: 2 },
  { call: "defineEnemy", from: "acme-kit", makes: "actor", takesName: true },
  { call: "useNear", from: "acme-kit", makes: "query" },
];

const ACTOR = `import { defineActor, definePrefab } from "@gwenjs/core/actor";
export function defineEnemy(name, stats) {
  return defineActor(name, definePrefab([]), () => stats);
}
export const defineBoss = defineEnemy;
`;

const SCENE = `import { defineScene } from "@gwenjs/core/scene";
export function defineLevel(name, factory) {
  return defineScene(name, factory);
}
`;

const QUERY = `import { useQuery } from "@gwenjs/core/system";
export function useNear(components) {
  return useQuery(components);
}
`;

const INDEX = `export * from "./scene.js";
export * from "./actor.js";
export * from "./query.js";
`;

/** The module of a kit named `name`, which declares `definers`. */
export function moduleFile(name: string, definers: readonly object[]): string {
  return `import { defineGwenModule } from "@gwenjs/kit/module";
export default defineGwenModule({
  meta: { name: ${JSON.stringify(name)} },
  definers: ${JSON.stringify(definers)},
  setup() {},
});
`;
}

/**
 * The files of the kit `acme-kit`, by path, under `folder`. With `definers`, it also exports
 * `./module`, whose module declares them; `null` leaves `./module` out.
 */
export function kitFiles(
  folder: string,
  definers: readonly object[] | null = KIT_DEFINERS,
): Record<string, string> {
  const exports: Record<string, string> = { ".": "./dist/index.js" };
  if (definers !== null) exports["./module"] = "./module.js";
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "acme-kit", type: "module", exports }),
    "dist/index.js": INDEX,
    "dist/actor.js": ACTOR,
    "dist/scene.js": SCENE,
    "dist/query.js": QUERY,
  };
  if (definers !== null) files["module.js"] = moduleFile("acme-kit", definers);
  return Object.fromEntries(
    Object.entries(files).map(([file, text]) => [`${folder}/${file}`, text]),
  );
}
