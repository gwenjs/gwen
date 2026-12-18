/**
 * One process of the prod dist of `bundle-features-off.test.ts`: it uses each feature once and
 * prints, as one JSON line, what each use did.
 */
import { startScenes } from "@gwenjs/core/bootstrap";
import { createEngine } from "@gwenjs/core/node";
import { defineScene, onEnter, useScenes, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { goTo } from "./helper";

/** `"ok"`, or the code and the message the use threw. */
async function outcomeOf(use: () => unknown): Promise<unknown> {
  try {
    await use();
    return "ok";
  } catch (error) {
    if (!(error instanceof Error)) return "not an error";
    return { code: "code" in error ? error.code : "no code", message: error.message };
  }
}

const probes: Record<string, unknown> = {};
const engine = await createEngine({ maxEntities: 16 });
try {
  await engine.startExternal();
  probes.hold = await outcomeOf(() => engine.time.holdSimulation("game")());
  probes.overlay = await outcomeOf(() => defineScene("Menu", () => {}, { overlay: "modal" }));
  probes.keepAlive = await outcomeOf(() => defineScene("Kept", () => {}, { keepAlive: true }));
  probes.guards = await outcomeOf(() => defineScene("Guarded", () => {}, { canEnter: () => true }));
  probes.preload = await outcomeOf(() => defineScene("Loaded", () => {}, { preload: () => {} }));

  let ticks = 0;
  const Tick = defineSystem("FeaturesOffTick", () => {
    onUpdate(() => {
      ticks += 1;
    });
  });
  const Main = defineScene("Main", () => {
    useSystem(Tick());
    onEnter(async () => {
      probes.navigation = await outcomeOf(() => useScenes());
    });
  });
  const House = defineScene("House", () => {});
  probes.start = await outcomeOf(() =>
    startScenes(
      engine,
      (registry) => {
        registry.register(Main);
        registry.register(House);
      },
      "Main",
    ),
  );
  for (let frame = 0; frame < 5; frame += 1) await engine.advance(1 / 60);
  probes.ticks = ticks;
  const navigator = engine.tryInject("scenes");
  probes.history =
    navigator === undefined ? "no navigator" : await outcomeOf(() => goTo(navigator, "House"));
} finally {
  await engine.stop();
}
console.log(JSON.stringify(probes));
