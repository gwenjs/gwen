/** The one place that imports `@gwenjs/vite`: only a built file that needs the rule loads it. */

/** `@gwenjs/vite/internal` of the project, the version that compiles the package. */
export async function loadCompiler(): Promise<unknown> {
  // Not a literal: the types of this package do not hold the sources of `@gwenjs/vite`.
  const entry: string = "@gwenjs/vite/internal";
  return import(/* @vite-ignore */ entry);
}
