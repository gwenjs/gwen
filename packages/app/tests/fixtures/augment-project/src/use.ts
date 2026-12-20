import { defineConfig } from "@gwenjs/app";
import { createEngine } from "@gwenjs/core";
import fixture from "./module";

export async function useAugmentedContracts(): Promise<number> {
  const engine = await createEngine();
  const n: number = engine.inject("fixture:svc").n;
  engine.hooks.hook("game:over", (s) => {
    const x: number = s;
    return x;
  });
  defineConfig({ modules: [fixture({ level: 1 })] });
  defineConfig({});
  return n;
}
