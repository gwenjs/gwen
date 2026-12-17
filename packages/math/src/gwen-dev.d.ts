/**
 * Build-flag declaration for this package's own typecheck.
 * Not imported, and excluded from the published `.d.ts` rollup: `@gwenjs/schema` already declares
 * the same `var` for every program that loads both packages. Math has no dependency on schema, so
 * this program needs its own copy. Both are `var` of the same type: a `const` here would clash with
 * schema's declaration (TS2451) in one program.
 */
declare global {
  var __GWEN_DEV__: boolean;
}

export {};
