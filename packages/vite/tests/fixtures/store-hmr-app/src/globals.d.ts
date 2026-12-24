/** Probes the store HMR fixture writes. One declaration, shared by every file under `src/`. */
export {};

declare global {
  var __storeScene: string | undefined;
  var __storeSystem: string | undefined;
  var __storeFirst: number | undefined;
  var __storeRead: { run: number; level: number } | undefined;
  var __storeStates: { run: { score: number }; level: { score: number } } | undefined;
}
