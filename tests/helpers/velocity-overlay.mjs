/**
 * What the velocity overlay holds, read for a test: its spawn table built in
 * one go (the overlay builds it a slice a frame), and the GPU bytes of the
 * textures it derives from a dataset that are still resident.
 */

/**
 * The spawn table of `transparency`'s visible cells, built in one go through
 * the overlay's own steps (`_createSpawnTableBuild`, `_advanceSpawnTableBuild`,
 * `_finishSpawnTableBuild`), copied out.
 *
 * @param {object} overlay - A `VelocityOverlay`
 * @param {Uint8Array} transparency
 * @param {number} cellCount
 * @param {Uint32Array|null} lodMembership
 * @param {{positions: Float32Array, dimension: number}|null} [placement]
 * @param {number} [start]
 * @returns {Uint32Array}
 */
export function spawnTableOf(overlay, transparency, cellCount, lodMembership, placement = null, start = 0) {
  const build = overlay._createSpawnTableBuild(transparency, cellCount, lodMembership, placement, start);
  while (!overlay._advanceSpawnTableBuild(build, null));
  return overlay._finishSpawnTableBuild(build).slice();
}

/**
 * The bytes of every derived texture the overlay still holds, each once: the
 * deletes it has not yet made, its position textures (pooled or a view's)
 * and each view's spawn and visibility textures.
 *
 * @param {object} overlay - A `VelocityOverlay`
 * @returns {bigint}
 */
export function residentDerivedTextureBytes(overlay) {
  const bytesByTexture = new Map(overlay._pendingDerivedTextureDeletes);
  const positionEntries = new Set([...overlay._positionTexturePool.values(), ...overlay._positionsRefByView.values()]);
  for (const entry of positionEntries) {
    const textureInfo = entry?.textureInfo;
    if (!textureInfo?.texture || bytesByTexture.has(textureInfo.texture)) continue;
    bytesByTexture.set(textureInfo.texture, overlay._getPackedTextureBytes(textureInfo, textureInfo.components * 4));
  }
  for (const state of overlay._spawnByView.values()) {
    for (const [textureInfo, bytesPerPixel] of [[state.textureInfo, 4], [state.visibilityTextureInfo, 1]]) {
      if (!textureInfo?.texture || bytesByTexture.has(textureInfo.texture)) continue;
      bytesByTexture.set(textureInfo.texture, overlay._getPackedTextureBytes(textureInfo, bytesPerPixel));
    }
  }
  let total = 0n;
  for (const bytes of bytesByTexture.values()) total += bytes;
  return total;
}
