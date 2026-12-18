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
if (!(+N > 0) || +N % SAMPLE_CHUNKS !== 0) {
  console.error(`N must be a positive multiple of ${SAMPLE_CHUNKS}, got ${N}`);
  process.exit(2);
}
const roomsPerChunk = +N / SAMPLE_CHUNKS;
/**
 * Builds one room. The caller owns the result.
 * @returns {{ e: { free?: () => void }, ex: { memory: { buffer: { byteLength: number } } } }}
 */
function makeRoom() {
  const g = createGlue();
  const ex = g.initSync({ module: mod });
  const e = new g.Engine(+maxEnt);
  if (variant === "physics2d") e.physics_init(0, -9.81, +maxEnt);
  if (variant === "physics3d") e.physics3d_init(0, -9.81, 0, +maxEnt);
  return { e, ex };
}
// Reference run, sized ~1 ms: one fixed WebAssembly.Memory, allocated and touched page by page.
// Each run builds exactly one Memory. It shares the allocator and the machine with the rooms.
const REF_PAGES = 320;
const PAGE_BYTES = 4096;
function referenceRun() {
  const r0 = performance.now();
  const bytesView = new Uint8Array(new WebAssembly.Memory({ initial: REF_PAGES }).buffer);
  for (let i = 0; i < bytesView.length; i += PAGE_BYTES) bytesView[i] = 1;
  return performance.now() - r0;
}
// Sampling phase, ABAB: one reference run, then one chunk of rooms, per chunk.
// Sampled rooms are released at the end of their chunk and never retained.
const chunkMs = [];
const refMs = [];
for (let c = 0; c < SAMPLE_CHUNKS; c++) {
  refMs.push(referenceRun());
  const rooms = [];
  const c0 = performance.now();
  for (let i = 0; i < roomsPerChunk; i++) rooms.push(makeRoom().e);
  chunkMs.push(performance.now() - c0);
  for (const e of rooms) if (typeof e.free === "function") e.free();
}
// Retention phase: N rooms stay alive; rss and linear memory are measured around it only.
const keep = [];
const rss2 = process.memoryUsage().rss;
t0 = performance.now();
for (let i = 0; i < +N; i++) {
  const { e, ex } = makeRoom();
  keep.push([e, ex]);
}
const dt = performance.now() - t0;
const rss3 = process.memoryUsage().rss;
const mem = keep.reduce((a, [, ex]) => a + ex.memory.buffer.byteLength, 0);
console.log(
  JSON.stringify({
    variant,
    N: +N,
    compile_ms: +compileMs.toFixed(1),
    total_ms: +dt.toFixed(1),
    ...summarize(chunkMs, roomsPerChunk),
    ref_samples: refMs.map((ms) => +ms.toFixed(3)),
    rss_compile_mib: +((rss1 - rss0) / 1048576).toFixed(1),
    rss_rooms_mib: +((rss3 - rss2) / 1048576).toFixed(1),
    rss_per_room_mib: +((rss3 - rss2) / 1048576 / N).toFixed(2),
    linear_mem_per_room_mib: +(mem / N / 1048576).toFixed(2),
  }),
);
