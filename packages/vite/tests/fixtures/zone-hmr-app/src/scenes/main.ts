import { Forest } from "../zones/forest";

// `defineScene` and `useZones` are not imported: they are auto-imports of the scene module.
export const Main = defineScene("main", () => {
  useZones([Forest], { focus: () => ({ x: 50, y: 50 }), loadDistance: 20 });
});
