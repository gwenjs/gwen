import { emit } from "@gwenjs/core";

/** Emits one hook in each framework namespace during setup. */
export function Plugin() {
  return {
    name: "framework-emit",
    setup() {
      emit("viewport:x");
      emit("camera:x");
      emit("physics:x");
      emit("physics3d:x");
    },
  };
}
