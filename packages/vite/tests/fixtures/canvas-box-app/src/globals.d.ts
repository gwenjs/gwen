/** What the canvas box fixture gives its page. */
declare global {
  /** The canvas of the game, read now. */
  interface Canvas {
    /** Its box in the page, in CSS pixels. */
    box: [number, number];
    /** `canvas.width` and `canvas.height`. */
    pixels: [number, number];
    /** The size of the last `resize` of gwen, rounded to pixels of the screen. */
    rounded: [number, number];
  }
  var __canvasBox:
    | {
        /** One game on a new element with this CSS. `size`: a size of its own, not the element's. */
        open(css: string, size?: readonly [number, number]): Promise<void>;
        /** The same game on `body`, which holds `text`, in a page with {@link sheet} of `css`. */
        openOnBody(css: string, text: string, size?: readonly [number, number]): Promise<void>;
        /** The CSS of the page: this one, with no margin, so `html` and `body` write no height. */
        sheet(css: string): void;
        /** Gives the element this CSS. */
        style(css: string): void;
        look(): Canvas;
        /** What a `ResizeObserver` of the test counts for the box of the canvas. */
        count(): Promise<[number, number]>;
        /** One picture per CSS. The opacity of its middle pixel, read once the browser drew it. */
        pictures(styles: readonly string[]): Promise<number[]>;
        /** Calls `resize` of the box in a `ResizeObserver` of a node as deep as the canvas. */
        resizeInObserver(): Promise<void>;
      }
    | undefined;
  /** What the `error` event of `window` told: the test listens before the game. */
  var __errors: string[] | undefined;
}

export {};
