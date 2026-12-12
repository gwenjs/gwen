/**
 * @file `@gwenjs/core/actor` entry. Re-exports `actor/` and installs the dev side before any
 * user code runs.
 *
 * @module
 */

import { installDev } from "./dev-install.js";

export * from "./actor/index.js";

installDev();
