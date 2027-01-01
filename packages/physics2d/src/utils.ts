/**
 * Derives a pseudo-entity index from a chunk ID for collision tracking.
 */
export function tilemapPseudoEntityFromChunkId(chunkId: number): number {
  return (chunkId | 0x80000000) >>> 0;
}
