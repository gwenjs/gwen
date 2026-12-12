/**
 * @file `@gwenjs/core/tween` entry. Re-exports `tween/` and installs the dev side before any
 * user code runs.
 *
 * @module
 */

import { installDev } from "./dev-install.js";

export * from "./tween/index.js";

installDev();
