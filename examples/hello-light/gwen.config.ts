import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  engine: {
    maxEntities: 10_000,
  },
  // The documented opt-out: this example keeps its JS gzip under the allowed size.
  features: { hiddenHold: false },
});
