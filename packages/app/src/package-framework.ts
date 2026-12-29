/**
 * The packages `@gwenjs/app` depends on. They come with the game, so a kit never asks the game to
 * list one as a plugin. A test holds this list equal to `dependencies` in `package.json`.
 */
export const FRAMEWORK_PACKAGES: readonly string[] = [
  "@gwenjs/camera-core",
  "@gwenjs/core",
  "@gwenjs/kit",
  "@gwenjs/renderer-core",
  "@gwenjs/schema",
  "c12",
  "defu",
  "hookable",
  "jiti",
  "semver",
];
