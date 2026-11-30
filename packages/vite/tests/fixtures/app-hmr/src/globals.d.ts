/** Probes the HMR fixture writes. One declaration, shared by every file under `src/`. */
export {};

declare global {
  var __systemVersion: string | undefined;
  var __shared: string | undefined;
  var __score0: number | undefined;
  var __actorVersion: string | undefined;
  var __markerId: string | undefined;
  var __layoutVersion: string | undefined;
  var __sceneEnter: string | undefined;
  var __levelEnter: string | undefined;
  var __scene: string | undefined;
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
    __go?: () => void;
    __mark?: string;
  }
}
