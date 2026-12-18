// No import: `defineZone` is an auto-import of the scene module.
export const Forest = defineZone("Forest", {
  area: { x: 0, y: 0, width: 100, height: 100 },
  state: () => ({ ticks: 0 }),
  setup(zone) {
    globalThis.__zoneSetup = "v1";
    globalThis.__zoneState = zone.state;
    zone.onUpdate(() => {
      zone.state.ticks += 1;
    });
  },
});
