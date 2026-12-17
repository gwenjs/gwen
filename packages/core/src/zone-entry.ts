/**
 * @file `@gwenjs/core/zone` entry. Zones are reached by this import only: a game that never
 * imports it carries no zone code and no zone error text.
 *
 * @module
 */

import { installDev } from "./dev-install.js";

export * from "./scene/zones/index.js";

installDev();
