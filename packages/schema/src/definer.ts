/**
 * The functions of a package that make what a function of GWEN makes, `definers` of a module.
 *
 * Types only.
 *
 * @module
 */

/** A package's function that makes what one of GWEN makes. */
export type GwenDefiner = {
  /** The name exported. */
  readonly call: string;
  /**
   * The import source. It is compared letter for letter: a package that exports the function
   * from two paths declares both.
   */
  readonly from: string;
  /**
   * The function takes a name, written as the FIRST argument. The build writes it for an actor, a
   * system and a prefab only. The game names the other kinds. Without this field, nothing is added
   * to the call.
   */
  readonly takesName?: true;
} & (
  | {
      /** Which function of GWEN the call stands for: what it makes. */
      readonly makes: "scene";
      /**
       * The position, from 0, of the argument that holds the options of the scene. That object is
       * given to `defineScene` as it is: same key, same meaning. A package that renames or
       * computes an option does not set it.
       */
      readonly optionsAt?: number;
    }
  | {
      /** Which function of GWEN the call stands for: what it makes. */
      readonly makes: "actor" | "system" | "prefab" | "query" | "component" | "layout" | "zone";
      /** For a scene only. */
      readonly optionsAt?: never;
    }
);
