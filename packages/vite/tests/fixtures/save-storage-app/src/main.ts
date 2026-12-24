import * as core from "@gwenjs/renderer-core";

globalThis.__newStorage = core.indexedDbStorage;
globalThis.__loaded = true;
