import { emit } from "@gwenjs/core";

// Twin of src/index.ts. setup emits one hook in each framework namespace.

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
