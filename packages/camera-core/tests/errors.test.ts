// packages/camera-core/tests/errors.test.ts
import { createEntityId, GwenError } from "@gwenjs/schema";
import { describe, it, expect } from "vitest";
import {
  CameraErrorCodes,
  CameraViewportNotFoundError,
  CameraEmptyPathError,
} from "../src/errors.js";
import * as errors from "../src/errors.js";

describe("CameraViewportNotFoundError", () => {
  it("has the correct code", () => {
    const err = new CameraViewportNotFoundError("minimap");
    expect(err.code).toBe(CameraErrorCodes.VIEWPORT_NOT_FOUND);
  });

  it("message includes the viewport id", () => {
    const err = new CameraViewportNotFoundError("minimap");
    expect(err.message).toContain("minimap");
  });

  it("hint includes the viewport id", () => {
    const err = new CameraViewportNotFoundError("minimap");
    if (__GWEN_DEV__) expect(err.hint).toContain("minimap");
    else expect(err.hint).toBeUndefined();
  });

  it("is an instance of Error", () => {
    expect(new CameraViewportNotFoundError("x")).toBeInstanceOf(Error);
  });

  it("name is CameraViewportNotFoundError", () => {
    expect(new CameraViewportNotFoundError("x").name).toBe("CameraViewportNotFoundError");
  });
});

describe("CameraEmptyPathError", () => {
  it("has the correct code", () => {
    const err = new CameraEmptyPathError();
    expect(err.code).toBe(CameraErrorCodes.EMPTY_PATH);
  });

  it("is an instance of Error", () => {
    expect(new CameraEmptyPathError()).toBeInstanceOf(Error);
  });

  it("name is CameraEmptyPathError", () => {
    expect(new CameraEmptyPathError().name).toBe("CameraEmptyPathError");
  });
});

describe("camera error grammar", () => {
  function assertDocs(error: GwenError, docsUrl: string): void {
    expect(error).toBeInstanceOf(GwenError);
    expect(error.docsUrl).toBe(docsUrl);
    expect(error.docsUrl).not.toContain("gwen" + "engine");
  }

  it.runIf(__GWEN_DEV__)("camera errors derive docsUrl and keep the hint dev-only (dev)", () => {
    const missing = new CameraViewportNotFoundError("minimap");
    const empty = new CameraEmptyPathError();
    assertDocs(missing, "https://gwenjs.github.io/gwen/api/errors#camera-viewport-not-found");
    assertDocs(empty, "https://gwenjs.github.io/gwen/api/errors#camera-empty-path");
    expect(missing.hint).toContain("minimap");
    expect(missing.message).toContain(`\nFix: ${missing.hint}`);
    expect(empty.hint?.length).toBeGreaterThan(0);
    expect(empty.message).toContain(`\nFix: ${empty.hint}`);
  });

  it.runIf(!__GWEN_DEV__)("camera errors derive docsUrl and keep the hint dev-only (prod)", () => {
    const missing = new CameraViewportNotFoundError("minimap");
    const empty = new CameraEmptyPathError();
    assertDocs(missing, "https://gwenjs.github.io/gwen/api/errors#camera-viewport-not-found");
    assertDocs(empty, "https://gwenjs.github.io/gwen/api/errors#camera-empty-path");
    expect(missing.hint).toBeUndefined();
    expect(empty.hint).toBeUndefined();
    expect(missing.message).not.toContain("Fix:");
    expect(empty.message).not.toContain("Fix:");
  });
});

/**
 * An error class of the follow family, reached by name: an absent class fails an assertion and
 * never a TypeError. The class is built with `Reflect.construct` and read by `code` and `message`.
 */
function made(name: string, args: readonly unknown[]): GwenError {
  const ctor: unknown = Reflect.get(errors, name);
  expect(typeof ctor, `${name} is exported as a function`).toBe("function");
  if (typeof ctor !== "function") throw new Error(`${name} is not a class`);
  const error: unknown = Reflect.construct(ctor, args);
  expect(error).toBeInstanceOf(GwenError);
  if (!(error instanceof GwenError)) throw new Error(`${name} is not a GwenError`);
  return error;
}

const CAMERA = createEntityId(7, 0);
const TARGET = createEntityId(9, 0);

describe("the follow errors", () => {
  it("CameraFollowTargetNoTransformError names the camera, the target and the kind of transform", () => {
    const error = made("CameraFollowTargetNoTransformError", [CAMERA, TARGET, "3d"]);

    expect(error.code).toBe("CAMERA:FOLLOW_TARGET_NO_TRANSFORM");
    expect(error.message).toContain("Camera 7 cannot follow entity 9: it has no 3D transform.");
    expect(Reflect.get(error, "cameraId")).toBe(CAMERA);
    expect(Reflect.get(error, "targetId")).toBe(TARGET);
    expect(Reflect.get(error, "source")).toBe("3d");
    expect(made("CameraFollowTargetNoTransformError", [CAMERA, TARGET, "2d"]).message).toContain(
      "it has no 2D transform.",
    );
  });

  it("CameraFollowTargetDeadError names the target and says it is not alive", () => {
    const error = made("CameraFollowTargetDeadError", [CAMERA, TARGET]);

    expect(error.code).toBe("CAMERA:FOLLOW_TARGET_DEAD");
    expect(error.message).toContain("Cannot follow entity 9: it is not alive.");
    expect(Reflect.get(error, "cameraId")).toBe(CAMERA);
    expect(Reflect.get(error, "targetId")).toBe(TARGET);
  });

  it("CameraInvalidFollowOptionsError names the field, the value and the rule", () => {
    const number = made("CameraInvalidFollowOptionsError", ["lerp", 1.5, "a number from 0 to 1"]);
    const string = made("CameraInvalidFollowOptionsError", ["source", "4d", '"2d" or "3d"']);

    expect(number.code).toBe("CAMERA:INVALID_FOLLOW_OPTIONS");
    expect(number.message).toContain('follow: "lerp" must be a number from 0 to 1. Received 1.5.');
    expect(Reflect.get(number, "field")).toBe("lerp");
    expect(Reflect.get(number, "received")).toBe(1.5);
    expect(string.message).toContain('follow: "source" must be "2d" or "3d". Received "4d".');
    expect(Reflect.get(string, "received")).toBe("4d");
  });

  it("CameraFollowTargetDormantError names the camera and the target and says the pool released it", () => {
    const error = made("CameraFollowTargetDormantError", [CAMERA, TARGET]);

    expect(error.code).toBe("CAMERA:FOLLOW_TARGET_DORMANT");
    expect(error.name).toBe("CameraFollowTargetDormantError");
    expect(error.message).toContain("Camera 7 cannot follow entity 9: its pool released it.");
    expect(error.docsUrl).toBe(
      "https://gwenjs.github.io/gwen/api/errors#camera-follow-target-dormant",
    );
    expect(Reflect.get(error, "cameraId")).toBe(CAMERA);
    expect(Reflect.get(error, "targetId")).toBe(TARGET);
  });

  it.runIf(__GWEN_DEV__)("CameraFollowTargetDormantError keeps its hint in dev", () => {
    const error = made("CameraFollowTargetDormantError", [CAMERA, TARGET]);

    expect(error.hint).toBe(
      "Acquire the pooled actor before following it, or listen to camera:follow-lost.",
    );
    expect(error.message).toContain(`\nFix: ${String(error.hint)}`);
  });

  it.runIf(!__GWEN_DEV__)("CameraFollowTargetDormantError has no hint in prod", () => {
    const error = made("CameraFollowTargetDormantError", [CAMERA, TARGET]);

    expect(error.hint).toBeUndefined();
    expect(error.message).not.toContain("Fix:");
  });

  it("CameraErrorCodes lists the four follow codes", () => {
    expect(CameraErrorCodes).toMatchObject({
      FOLLOW_TARGET_DEAD: "CAMERA:FOLLOW_TARGET_DEAD",
      FOLLOW_TARGET_DORMANT: "CAMERA:FOLLOW_TARGET_DORMANT",
      FOLLOW_TARGET_NO_TRANSFORM: "CAMERA:FOLLOW_TARGET_NO_TRANSFORM",
      INVALID_FOLLOW_OPTIONS: "CAMERA:INVALID_FOLLOW_OPTIONS",
    });
  });

  it.runIf(__GWEN_DEV__)(
    "the CAMERA:FOLLOW errors derive docsUrl and keep the hint dev-only (dev)",
    () => {
      const dead = made("CameraFollowTargetDeadError", [CAMERA, TARGET]);
      const none = made("CameraFollowTargetNoTransformError", [CAMERA, TARGET, "2d"]);
      const invalid = made("CameraInvalidFollowOptionsError", ["lerp", 2, "a number from 0 to 1"]);

      expect(dead.docsUrl).toBe(
        "https://gwenjs.github.io/gwen/api/errors#camera-follow-target-dead",
      );
      expect(none.docsUrl).toBe(
        "https://gwenjs.github.io/gwen/api/errors#camera-follow-target-no-transform",
      );
      expect(invalid.docsUrl).toBe(
        "https://gwenjs.github.io/gwen/api/errors#camera-invalid-follow-options",
      );
      expect(dead.hint).toBe(
        "Follow a live entity, or call clearCameraFollow when the target is destroyed.",
      );
      expect(none.hint).toBe(
        "Call useTransform() or useTransform3D() in the target actor, or give it a physics body. A Camera component on the target is not read.",
      );
      expect(dead.message).toContain(`\nFix: ${dead.hint}`);
      expect(none.message).toContain(`\nFix: ${none.hint}`);
    },
  );

  it.runIf(!__GWEN_DEV__)(
    "the CAMERA:FOLLOW errors derive docsUrl and keep the hint dev-only (prod)",
    () => {
      const dead = made("CameraFollowTargetDeadError", [CAMERA, TARGET]);
      const none = made("CameraFollowTargetNoTransformError", [CAMERA, TARGET, "2d"]);
      const invalid = made("CameraInvalidFollowOptionsError", ["lerp", 2, "a number from 0 to 1"]);

      expect(dead.docsUrl).toBe(
        "https://gwenjs.github.io/gwen/api/errors#camera-follow-target-dead",
      );
      expect(none.docsUrl).toBe(
        "https://gwenjs.github.io/gwen/api/errors#camera-follow-target-no-transform",
      );
      expect(invalid.docsUrl).toBe(
        "https://gwenjs.github.io/gwen/api/errors#camera-invalid-follow-options",
      );
      expect(dead.hint).toBeUndefined();
      expect(none.hint).toBeUndefined();
      expect(dead.message).not.toContain("Fix:");
      expect(none.message).not.toContain("Fix:");
    },
  );
});
