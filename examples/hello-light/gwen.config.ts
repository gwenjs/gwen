import { defineConfig } from "@gwenjs/app";

// #region config
const config = defineConfig({ engine: { maxEntities: 10_000 } });
// #endregion config

// The documented opt-out: it keeps the JS gzip of this example under its allowed size.
export default defineConfig({ ...config, features: { hiddenHold: false } });
