import { defineComponent, Types } from "@gwenjs/core";

export const Tally = defineComponent({
  name: "Tally",
  schema: { value: Types.f32 },
});
