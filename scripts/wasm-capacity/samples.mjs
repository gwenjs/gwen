/** Number of timed chunks per start run. */
export const SAMPLE_CHUNKS = 5;

/**
 * Turns the wall time of each chunk into ms per room, and keeps the minimum.
 * @param {number[]} chunkMs wall time of each chunk
 * @param {number} roomsPerChunk rooms created in each chunk
 * @returns {{ ms_samples: number[], ms_per_room: number }}
 */
export function summarize(chunkMs, roomsPerChunk) {
  const ms_samples = chunkMs.map((ms) => +(ms / roomsPerChunk).toFixed(3));
  return { ms_samples, ms_per_room: Math.min(...ms_samples) };
}
