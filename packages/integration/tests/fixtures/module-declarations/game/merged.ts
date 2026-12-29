import merged from "../merged.js";

declare module "../merged.js" {
  interface Names {
    Player: true;
  }
}

export const right = merged({ entities: { Player: "hero" } });
export const wrong = merged({ entities: { Mobb: "hero" } }); // error: Mobb
