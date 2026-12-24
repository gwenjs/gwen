/** @file `@gwenjs/core/store` entry: a game that never imports it carries no store code. */

import { installDev } from "./dev-install.js";
import { installStoreDev } from "./scene/store/scene-states.js";

export * from "./scene/store/index.js";
export * from "./scene/store/save.js";

installDev();
installStoreDev();
