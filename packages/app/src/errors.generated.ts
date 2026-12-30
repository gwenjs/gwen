// @generated
export const AppGeneratedErrorCodes = {
  /** A module `setup()` threw. The `cause` is that throw. */
  MODULE_SETUP_FAILED: "APP:MODULE_SETUP_FAILED",
  /** The module package or file could not be imported, the import fails module validation (the `cause` is `KIT:MODULE_INVALID` and names the fields). A package with no `./module` export is `APP:MODULE_ENTRY_MISSING`. */
  MODULE_LOAD_FAILED: "APP:MODULE_LOAD_FAILED",
  /** A module package declares no `./module` export. The message names the package. */
  MODULE_ENTRY_MISSING: "APP:MODULE_ENTRY_MISSING",
  /** `kit.addPlugin()`, or `resolveGwenConfig` for an entry of `plugins` or `logger.providers` in `gwen.config.ts` (message path `plugins.0`), received something that is not a `PluginDeclaration { src, export?, name?, options?, optionsFrom?, requires?, provides?, devOnly? }` (an instance, a function, or an object without a string `src`), or `name` is not a non-empty string, or the `options` are not JSON-serializable (message `Plugin declaration "<src>" has options that are not JSON-serializable.`), or `options` and `optionsFrom` are both set (message `Plugin declaration "<src>" has both options and optionsFrom.`), or `optionsFrom` is not a non-empty string or a plain map of non-empty strings (message `Plugin declaration "<src>" has an optionsFrom that is not a non-empty string or a map of non-empty strings.`), or `requires` or `provides` has the wrong shape (`requires` is a record of `plugins`, `services` and `optional` lists; a `plugins` entry is a string or `{ name, extensionApi: { major, minor } }` with `major` an integer from 1 and `minor` an integer from 0; `provides` is a list of strings). A failure of `kit.addPlugin()` is wrapped in `APP:MODULE_SETUP_FAILED`, whose `cause` is this error. A failure of the config is thrown as it is, not wrapped. */
  PLUGIN_NOT_DECLARATIVE: "APP:PLUGIN_NOT_DECLARATIVE",
  /** A declaration lists a `requires.plugins` name that no bootstrap plugin, config plugin, earlier declaration (by its `name`) or framework provider installs. A `devOnly` declaration does not install that name for a declaration without `devOnly`. The message is `Module "<module>" requires plugin "<name>", which no module or config plugin installs.` A declaration without `name` installs nothing for this check. The build does not load plugin code and does not check the extension API: `engine.use()` does that at runtime. */
  PLUGIN_REQUIREMENT_MISSING: "APP:PLUGIN_REQUIREMENT_MISSING",
  /** A declaration requires a provider that a later declaration registers. The message is `Module "<consumer>" requires "<name>", which module "<provider>" declares later.` The build inserts a framework provider itself, and keeps one the author declared earlier. It never reorders the author's modules. */
  PLUGIN_REQUIREMENT_ORDER: "APP:PLUGIN_REQUIREMENT_ORDER",
  /** A declaration lists a hard `requires.services` key that no module, config plugin, bootstrap plugin, engine key or framework provider provides. A dev engine key counts only for a `devOnly` declaration, and a `devOnly` provider does not satisfy a declaration without `devOnly`. The message is `Module "<module>" requires service "<key>", which no module, config plugin or framework provider installs.` */
  SERVICE_PROVIDER_MISSING: "APP:SERVICE_PROVIDER_MISSING",
  /** No `gwen.config.ts` (or `.js` / `.mjs` / `.cjs`) was found, the file has no default export, or the file threw while loading. */
  CONFIG_LOAD_FAILED: "APP:CONFIG_LOAD_FAILED",
  /** A field does not match the expected shape. `resolveGwenConfig` reports an engine field, a non-object `engine` or `logger`, a tuple module entry, and a variant shape. `resolveGwenConfig` also reports a value that is not JSON in a key the browser reads: an instance or a function in `plugins.0` or `logger.providers.0`, a class instance in `viewports`, and `screen.sizeProvider`. `GwenApp.setupModules` reports an unknown top-level key, a module section that is not an object, a `validate` issue, and a value that is not JSON-serializable, including a cycle or `undefined` in an array. The message names the path, the expected shape, and the received value. An empty config path renders `Invalid gwen.config:` with no parentheses. */
  CONFIG_INVALID: "APP:CONFIG_INVALID",
  /** In `GwenApp.setupModules`, two modules declare different core builds in `meta.coreBuild.id`, an explicit `engine.variant` differs from the declared core build, two modules share one `configKey`, a `configKey` is reserved, or two modules, neither above the other, give two values for one option of a module they bring or change one of its slots in two ways. The message names both sides. */
  CONFIG_CONFLICT: "APP:CONFIG_CONFLICT",
  /** A kit misses a peer or gets it wrong: a plugin the game does not list or did not install, a version out of the range of the kit, or two copies. An optional slot that is on counts too: its `package` is absent or unlisted, or is an optional peer out of range or in two copies. `GwenPackageError.packages` holds these issues, and the message has one line for each. `GwenApp.setupModules` throws it before any `setup`. `loadRawGwenConfig` throws it when the config does not load because such a package is absent; `cause` is then the error of Node. */
  PACKAGE_ISSUES: "APP:PACKAGE_ISSUES",
} as const;

export const ENGINE_CODES = [] as const;
