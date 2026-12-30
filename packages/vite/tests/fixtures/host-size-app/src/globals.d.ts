/** What the host size fixture gives its page. */
declare global {
  /**
   * In order: `resize <game> <width>x<height>@<dpr>` and `render <game>` of each renderer, and the
   * `window` of a test that listens to `resize`. A line equal to the last one is not repeated.
   */
  var __log: string[] | undefined;
  var __games:
    | {
        /** One engine on the element `id`. `px`: its renderer sizes its canvas in pixels. */
        open(id: string, canvas?: "px"): Promise<void>;
        stop(id: string): Promise<void>;
        /** `useScreen("main").pixels` of the engine of `id`. */
        pixels(id: string): readonly [number, number] | undefined;
      }
    | undefined;
}

export {};
