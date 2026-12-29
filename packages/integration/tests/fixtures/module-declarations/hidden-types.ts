// `tag` is not exported: a type written out in full cannot name it.
declare const tag: unique symbol;

export interface HiddenOptions {
  speed?: number;
  [tag]?: number;
}
