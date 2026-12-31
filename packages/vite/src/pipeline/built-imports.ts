/**
 * The names that built code imports, with their module. Published packages hold these imports,
 * so a listed name keeps its shape until the next major: a new shape takes a new name.
 * A source transform writes its imports from here.
 */

/** One name that built code imports. */
export interface BuiltImport {
  readonly name: string;
  readonly module: string;
  /** False: only an older build writes it. */
  readonly written: boolean;
}

const BOOTSTRAP = "@gwenjs/core/bootstrap";

export const ASYNC_CONTEXT = { name: "asyncContext", module: BOOTSTRAP, written: true } as const;
export const ASYNC_EACH = { name: "asyncEach", module: BOOTSTRAP, written: true } as const;
const EXECUTE_ASYNC = { name: "executeAsync", module: BOOTSTRAP, written: false } as const;

export const BUILT_IMPORTS: readonly BuiltImport[] = [ASYNC_CONTEXT, ASYNC_EACH, EXECUTE_ASYNC];
