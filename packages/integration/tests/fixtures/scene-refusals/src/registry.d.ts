// What `.gwen/types/scenes.d.ts` declares for a project with two scenes, one of them an overlay.
declare module "@gwenjs/schema" {
  interface GwenSceneRegistry {
    Level: true;
    Pause: true;
  }
  interface GwenSceneOverlays {
    Pause: true;
  }
}

export {};
