/**
 * @file `@gwenjs/core/system` entry. Re-exports `system/` and installs the dev side before any
 * user code runs.
 *
 * @module
 */

import { installDev } from "./dev-install.js";

export * from "./system/index.js";

installDev();
