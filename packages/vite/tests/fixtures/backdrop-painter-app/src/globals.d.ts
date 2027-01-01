/** What the backdrop painter fixture gives its page. */
declare global {
  /** One picture for each zoom: the colours of all its pixels, sorted. */
  var __drawBackdrop: ((zooms: readonly number[]) => Promise<string[][]>) | undefined;
}

export {};
