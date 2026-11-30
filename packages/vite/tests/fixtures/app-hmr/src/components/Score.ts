import { defineComponent, Types } from "@gwenjs/core";

export const Score = defineComponent({
  name: "Score",
  schema: { value: Types.f32 },
});
