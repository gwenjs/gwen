/**
 * The absolute file URL of `@gwenjs/kit/module`. A fixture project lives in a temp root that has no
 * `@gwenjs/kit`, so a fixture module imports `defineGwenModule` from this URL.
 */
export const KIT_MODULE_URL: string = import.meta.resolve("@gwenjs/kit/module");

/** The import line of a fixture module source that calls `defineGwenModule`. */
export const KIT_MODULE_IMPORT = `import { defineGwenModule } from ${JSON.stringify(KIT_MODULE_URL)};\n`;
