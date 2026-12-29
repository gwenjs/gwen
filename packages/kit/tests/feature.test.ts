import { GwenError } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import * as kit from "../src/index.js";

const INVALID = "KIT:FEATURE_DISABLED_INVALID";

/** `featureDisabled`, after an assertion that the package exports it. */
function disabled(namespace: string, feature: string, what: string): GwenError {
  expect(typeof kit.featureDisabled, "@gwenjs/kit exports featureDisabled").toBe("function");
  return kit.featureDisabled(namespace, feature, what);
}

/** The GwenError that `run` throws. */
function thrownBy(run: () => unknown): GwenError {
  try {
    run();
  } catch (error) {
    if (error instanceof GwenError) return error;
    throw error;
  }
  return expect.unreachable("the call did not throw");
}

describe("featureDisabled", () => {
  it.runIf(__GWEN_DEV__)("dev message holds sentence", () => {
    const error = disabled("AUDIO", "audioTimeScale", "followTimeScale");
    expect(error.code).toBe("AUDIO:FEATURE_DISABLED");
    expect(error.message).toContain(
      'followTimeScale needs the build feature "audioTimeScale", which is off in this build. Set features.audioTimeScale = true in gwen.config.ts.',
    );
  });

  it.runIf(!__GWEN_DEV__)("prod message is short", () => {
    const error = disabled("AUDIO", "audioTimeScale", "followTimeScale");
    expect(error.code).toBe("AUDIO:FEATURE_DISABLED");
    expect(error.message).toContain("features.audioTimeScale is off (followTimeScale)");
    expect(error.message).not.toContain("needs the build feature");
  });

  it("is a GwenError with the docs base", () => {
    const rows = [
      ["AUDIO", "https://gwenjs.github.io/audio"],
      ["ASSETS", "https://gwenjs.github.io/assets"],
      ["INPUT", "https://gwenjs.github.io/input"],
      ["RENDERER_HTML", "https://gwenjs.github.io/renderer-html"],
      ["KIT", "https://gwenjs.github.io/gwen"],
    ] as const;
    for (const [namespace, base] of rows) {
      const error = disabled(namespace, "audioTimeScale", "followTimeScale");
      expect(error instanceof GwenError, namespace).toBe(true);
      expect(error.code, namespace).toBe(`${namespace}:FEATURE_DISABLED`);
      expect(error.docsUrl.startsWith(`${base}/api/errors#`), namespace).toBe(true);
      expect(error.message, namespace).toContain(error.docsUrl);
    }
  });

  it("builds the disabled error of SPRITE and PLATFORMER", () => {
    const rows = [
      ["SPRITE", "https://gwenjs.github.io/sprite"],
      ["PLATFORMER", "https://gwenjs.github.io/platformer-2d"],
    ] as const;
    for (const [namespace, base] of rows) {
      const build = () => kit.featureDisabled(namespace, "audioTimeScale", "followTimeScale");
      expect(build, namespace).not.toThrow();
      const error = build();
      expect(error.code, namespace).toBe(`${namespace}:FEATURE_DISABLED`);
      expect(error.docsUrl.startsWith(`${base}/api/errors#`), namespace).toBe(true);
    }
  });

  it("unknown or inherited namespace is refused", () => {
    expect(typeof kit.featureDisabled, "@gwenjs/kit exports featureDisabled").toBe("function");
    for (const namespace of ["NOPE", "toString", "constructor", "__proto__"]) {
      const error = thrownBy(() => kit.featureDisabled(namespace, "audioTimeScale", "follow"));
      expect(error.code, namespace).toBe(INVALID);
      expect(error.message, namespace).toContain("namespace");
      expect(error.message, namespace).toContain(JSON.stringify(namespace));
    }
  });

  it("empty namespace, feature or what is refused", () => {
    expect(typeof kit.featureDisabled, "@gwenjs/kit exports featureDisabled").toBe("function");
    const calls = [
      ["namespace", () => kit.featureDisabled("", "audioTimeScale", "follow")],
      ["feature", () => kit.featureDisabled("AUDIO", "", "follow")],
      ["what", () => kit.featureDisabled("AUDIO", "audioTimeScale", "")],
    ] as const;
    for (const [argument, run] of calls) {
      const error = thrownBy(run);
      expect(error.code, argument).toBe(INVALID);
      expect(error.message, argument).toContain(argument);
    }
  });
});
