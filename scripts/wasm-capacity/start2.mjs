import fs from "node:fs";
import { SAMPLE_CHUNKS, summarize } from "./samples.mjs";
const [variant, N, maxEnt = "10000"] = process.argv.slice(2);
const { createGlue } = await import(`./${variant}/gwen_core_factory.js`);
const bytes = fs.readFileSync(`./${variant}/gwen_core_bg.wasm`);
const rss0 = process.memoryUsage().rss;
let t0 = performance.now();
const mod = await WebAssembly.compile(bytes);
const compileMs = performance.now() - t0;
const rss1 = process.memoryUsage().rss;
const keep = [];
if (!(+N > 0) || +N % SAMPLE_CHUNKS !== 0) {
  console.error(`N must be a positive multiple of ${SAMPLE_CHUNKS}, got ${N}`);
  process.exit(2);
}
const roomsPerChunk = +N / SAMPLE_CHUNKS;
const chunkMs = [];
t0 = performance.now();
for (let c = 0; c < SAMPLE_CHUNKS; c++) {
  const c0 = performance.now();
  for (let i = 0; i < roomsPerChunk; i++) {
    const g = createGlue();
    const ex = g.initSync({ module: mod });
    const e = new g.Engine(+maxEnt);
    if (variant === "physics2d") e.physics_init(0, -9.81, +maxEnt);
    if (variant === "physics3d") e.physics3d_init(0, -9.81, 0, +maxEnt);
    keep.push([e, ex]);
  }
  chunkMs.push(performance.now() - c0);
}
const dt = performance.now() - t0;
const rss2 = process.memoryUsage().rss;
const mem = keep.reduce((a, [, ex]) => a + ex.memory.buffer.byteLength, 0);
console.log(
  JSON.stringify({
    variant,
    N: +N,
    compile_ms: +compileMs.toFixed(1),
    total_ms: +dt.toFixed(1),
    ...summarize(chunkMs, roomsPerChunk),
    rss_compile_mib: +((rss1 - rss0) / 1048576).toFixed(1),
    rss_rooms_mib: +((rss2 - rss1) / 1048576).toFixed(1),
    rss_per_room_mib: +((rss2 - rss1) / 1048576 / N).toFixed(2),
    linear_mem_per_room_mib: +(mem / N / 1048576).toFixed(2),
  }),
);
