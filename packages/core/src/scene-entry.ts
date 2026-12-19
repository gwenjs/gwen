/**
 * @file `@gwenjs/core/scene` entry. Re-exports `scene/` and installs the dev side before any
 * user code runs.
 *
 * @module
 */

import { installDev } from "./dev-install.js";

export * from "./scene/index.js";

installDev();
