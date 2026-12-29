/** The plugin of the package. Its own import of `useSparkle` matches the rule of the feature. */

import { useSparkle } from "kit-weight-sparkle";

declare const __GWEN_SPARKLE__: boolean;

export function SparklePlugin() {
  return {
    name: "sparkle",
    setup() {
      if (__GWEN_SPARKLE__) useSparkle();
    },
  };
}
