/**
 * Names core runtime tests pass to `requires.plugins`.
 * `major: number` keeps a numeric major assignable in the object form.
 */
declare module "@gwenjs/schema" {
  interface GwenPluginRegistry {
    // Declared here so a test that imports only this file still sees the name. The camera-core
    // package declares the same type, so the two declarations merge.
    "camera-core": {};
    B: {};
    p1: {};
    p2: {};
    missing: {};
    base: { readonly extensionApi: { readonly major: number } };
    gone: { readonly extensionApi: { readonly major: number } };
    E1: { readonly extensionApi: { readonly major: number } };
  }
}

export {};
