/** Probes the HMR fixture writes. One declaration, shared by every file under `src/`. */
export {};

declare global {
  var __systemVersion: string | undefined;
  var __shared: string | undefined;
  var __score0: number | undefined;
  var __actorVersion: string | undefined;
  var __markerId: string | undefined;
  var __markerByTag: Record<string, string> | undefined;
  var __markerTagById: Record<string, string> | undefined;
  var __markerRuns: number | undefined;
  var __extraId: string | undefined;
  var __extraRuns: number | undefined;
  var __layoutVersion: string | undefined;
  var __sceneEnter: string | undefined;
  var __levelEnter: string | undefined;
  var __pluginLog: string[] | undefined;
  var __linkedVersion: string | undefined;
  var __prebundledVersion: string | undefined;
  var __factoryEngine: unknown;
  var __engineIdentity: boolean | undefined;
  var __scene: string | undefined;
  var __limits: number | undefined;
  var __state: string | undefined;

  interface Window {
    __hmrProbe?: {
      snapshot(): {
        state: string;
        scene: string | null;
        entityCount: number;
        frameCount: number;
      };
    };
    __outside?: {
      make(value: number): string;
      read(): { id: string; value: number | undefined } | undefined;
    };
    __go?: () => void;
    __goMenu?: () => void;
    __mark?: string;
  }
}
