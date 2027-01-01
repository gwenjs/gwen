/** What the backdrop painter fixture gives its page. */
declare global {
  /** One straight picture of the map. */
  interface Straight {
    /** The colours of all its pixels, sorted. */
    readonly colours: string[];
    /** The pixels that are half of each of two tiles side by side, at their place. */
    readonly mixed: number;
    /** The pixels that are neither that nor a tile at their place. */
    readonly wrong: number;
  }
  /** One picture of the map for a camera that turns. */
  interface Turned {
    readonly colours: string[];
    /** Enough tiles have their middle on the screen to say something. */
    readonly several: boolean;
    /** The tiles whose middle shows something else. */
    readonly misplaced: number;
  }
  /** One picture of a painter that is kept: its colours, and what changed since the first look. */
  interface Look {
    readonly colours: string[];
    readonly changed: number;
  }
  /** The map and the picture that repeats, straight and turned. */
  interface Looks {
    readonly map: Look;
    readonly turnedMap: Look;
    readonly sky: Look;
    readonly turnedSky: Look;
  }
  /** The witnesses made in the page, those that live, and the signals of the painters. */
  interface Witnesses {
    readonly flat: number;
    readonly webgl: number;
    readonly live: number;
    readonly told: number;
  }
  var __lossBackdrop: typeof import("./loss") | undefined;
  /** One picture for each zoom. */
  var __drawBackdrop: ((zooms: readonly number[]) => Promise<Straight[]>) | undefined;
  var __turnBackdrop:
    | ((turns: readonly (readonly [angle: number, zoom: number])[]) => Promise<Turned[]>)
    | undefined;
  /** The colours of one picture for each zoom. */
  var __repeatBackdrop: ((zooms: readonly number[]) => Promise<string[][]>) | undefined;
}

export {};
