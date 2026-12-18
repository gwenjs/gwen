/** Probes the zone HMR fixture writes. One declaration, shared by every file under `src/`. */
export {};

declare global {
  var __zoneSetup: string | undefined;
  var __zoneState: { ticks: number; stamp?: string } | undefined;
}
