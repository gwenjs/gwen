/** What the host size fixture gives its page. */
declare global {
  /** One picture of a game of `__shown`, read once the browser drew it. */
  interface Shown {
    /** The pixels across its canvas, and the opacity of its middle pixel. */
    canvas: number;
    alpha: number;
    /** `useScreen("main").pixels.width`. */
    screen: number;
    /** Of its last `renderViews`: the views, the width of `pixelRect` and of the projection. */
    views: number;
    rect: number;
    projection: number;
    /** The column its actor is shown at, or -1, and where its two last steps put it. */
    bar: number;
    from: number;
    to: number;
  }
  /** Before one picture: a new width by game, and the game that runs one `advance()`. */
  interface Step {
    widths?: Readonly<Record<string, number>>;
    advance?: string;
  }
  /** After one picture, of a game of `__html`. */
  interface Laid {
    /** The `clientWidth` of its element. */
    element: number;
    /** The width last given to `resize()` of its HTML renderer. */
    given: number;
    /** `useScreen("main").pixels.width`. */
    screen: number;
  }
  var __html:
    | {
        /**
         * One engine on a new element of 400 by 200, with an HTML renderer only. `transition`: its
         * width takes 300 ms. `ofElement`: its provider is `BrowserSizeProvider` of the element.
         * `external`: only `advance()` runs it.
         */
        open(
          id: string,
          options?: { transition?: boolean; ofElement?: boolean; external?: boolean },
        ): Promise<void>;
        /** `count` pictures, the width of the element of `id` set before the first one. */
        run(id: string, count: number, width?: number): Promise<Laid[]>;
      }
    | undefined;
  var __shown:
    | {
        /** One engine on a new element of 400 by 200. `external`: only `advance()` runs it. */
        open(
          id: string,
          options?: { physicsHz?: number; targetFPS?: number; external?: boolean },
        ): Promise<void>;
        /** One picture per step. Each gives what every game shows after it. */
        run(steps: readonly Step[]): Promise<Array<Readonly<Record<string, Shown>>>>;
        hold(id: string): void;
        /** `resize <width>` and `render` of the renderer of `id` since the last `clear`, in order. */
        log(id: string): string[];
        clear(): void;
      }
    | undefined;
  /**
   * In order: `resize <game> <width>x<height>@<dpr>` and `render <game>` of each renderer, and the
   * `window` of a test that listens to `resize`. A line equal to the last one is not repeated.
   */
  var __log: string[] | undefined;
  var __games:
    | {
        /**
         * One engine on the element `on`, or `id`. `px`: its renderer sizes its canvas in pixels.
         * `bare`: it has no renderer. `size`: the size of the game, in place of the one of `on`.
         */
        open(
          id: string,
          canvas?: "px",
          options?: { on?: string; bare?: boolean; size?: readonly [number, number] },
        ): Promise<void>;
        /** `x`, `y`, `scaleX` and `scaleY` of `toGamePoint` of the engine of `id`. */
        point(id: string, x: number, y: number): number[] | undefined;
        stop(id: string): Promise<void>;
        /** `useScreen("main").pixels` of the engine of `id`. */
        pixels(id: string): readonly [number, number] | undefined;
      }
    | undefined;
}

export {};
