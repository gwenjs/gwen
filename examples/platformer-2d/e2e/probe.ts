import { expect, type Page } from "@playwright/test";

declare global {
  interface Window {
    __gwenProbe?: { snapshot(): ProbeSnapshot };
  }
}

/** Fields the example probe publishes on `window.__gwenProbe`. */
export interface ProbeSnapshot {
  state: string;
  scene: string | null;
  frameCount: number;
  entityCount: number;
  errors: readonly { level: string; code: string; message: string }[];
  hasPhaseMs: boolean | undefined;
  coinsCollected: number;
  playerX: number;
  driftX: number;
  fps: number;
  rawFrameTimeMs: number;
  simulationHoldReasons: string[];
  steps: number;
  ticks: number;
  stepsAtFirstShownTick: number | null;
}

function serverReachable(): boolean {
  const raw = process.env["GWEN_EXAMPLE_SERVER"] ?? "";
  return raw.includes('"reachable":true');
}

/** Fail on the server assertion before the page is opened. */
export async function openExample(page: Page): Promise<void> {
  expect(serverReachable(), "the example server answered").toBe(true);
  await page.goto("/");
}

/** Fail on the dev server assertion before the page is opened. */
export async function openDevExample(page: Page): Promise<void> {
  const raw = process.env["GWEN_EXAMPLE_DEV_SERVER"] ?? "";
  expect(raw.includes('"reachable":true'), "the vite dev server answered").toBe(true);
  await page.goto("/");
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function asNumber(value: unknown): number {
  return typeof value === "number" ? value : Number.NaN;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function errorList(source: object): ProbeSnapshot["errors"] {
  const value: unknown = "errors" in source ? source.errors : undefined;
  if (!Array.isArray(value)) return [];
  const errors: { level: string; code: string; message: string }[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    errors.push({
      level: asString("level" in entry ? entry.level : undefined),
      code: asString("code" in entry ? entry.code : undefined),
      message: asString("message" in entry ? entry.message : undefined),
    });
  }
  return errors;
}

/** Read the probe. `undefined` when the page never published one. */
export async function snap(page: Page): Promise<ProbeSnapshot | undefined> {
  const value: unknown = await page.evaluate(() => {
    const probe = window.__gwenProbe;
    if (probe === undefined) return undefined;
    return probe.snapshot();
  });
  if (typeof value !== "object" || value === null) return undefined;
  const state = "state" in value ? value.state : undefined;
  const scene = "scene" in value ? value.scene : undefined;
  const frameCount = "frameCount" in value ? value.frameCount : undefined;
  const entityCount = "entityCount" in value ? value.entityCount : undefined;
  const hasPhaseMs = "hasPhaseMs" in value ? value.hasPhaseMs : undefined;
  const coinsCollected = "coinsCollected" in value ? value.coinsCollected : undefined;
  const playerX = "playerX" in value ? value.playerX : undefined;
  const driftX = "driftX" in value ? value.driftX : undefined;
  const fps = "fps" in value ? value.fps : undefined;
  const rawFrameTimeMs = "rawFrameTimeMs" in value ? value.rawFrameTimeMs : undefined;
  const reasons = "simulationHoldReasons" in value ? value.simulationHoldReasons : undefined;
  const steps = "steps" in value ? value.steps : undefined;
  const ticks = "ticks" in value ? value.ticks : undefined;
  const shown = "stepsAtFirstShownTick" in value ? value.stepsAtFirstShownTick : undefined;
  return {
    state: asString(state),
    scene: typeof scene === "string" ? scene : null,
    frameCount: asNumber(frameCount),
    entityCount: asNumber(entityCount),
    errors: errorList(value),
    hasPhaseMs: asBoolean(hasPhaseMs),
    coinsCollected: asNumber(coinsCollected),
    playerX: asNumber(playerX),
    driftX: asNumber(driftX),
    fps: asNumber(fps),
    rawFrameTimeMs: asNumber(rawFrameTimeMs),
    simulationHoldReasons: stringList(reasons),
    steps: asNumber(steps),
    ticks: asNumber(ticks),
    stepsAtFirstShownTick: typeof shown === "number" ? shown : null,
  };
}

export async function waitForRunning(page: Page): Promise<void> {
  await expect.poll(async () => (await snap(page))?.state, { timeout: 15_000 }).toBe("running");
}

export async function enterLevel(page: Page): Promise<void> {
  expect((await snap(page))?.scene).toBe("menu");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await snap(page))?.scene, { timeout: 15_000 }).toBe("level");
}
