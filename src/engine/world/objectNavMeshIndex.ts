export function packRgbKey(r: number, g: number, b: number): number {
  return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255)
}

export function buildPackedColorToEntity(colorToEntity: Map<string, string>): Map<number, string> {
  const packed = new Map<number, string>()
  for (const [key, entity] of colorToEntity) {
    const comma1 = key.indexOf(',')
    if (comma1 < 0) continue
    const comma2 = key.indexOf(',', comma1 + 1)
    if (comma2 < 0) continue
    const r = Number(key.slice(0, comma1))
    const g = Number(key.slice(comma1 + 1, comma2))
    const b = Number(key.slice(comma2 + 1))
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue
    packed.set(packRgbKey(r, g, b), entity)
  }
  return packed
}

export function indexObjectMapPixels(
  pixels: Uint8ClampedArray | Uint8Array,
  pixelCount: number,
  colorToEntity: Map<string, string>
): { entityIdByPixel: Uint8Array; entitiesById: string[] } {
  const packedColorToEntity = buildPackedColorToEntity(colorToEntity)
  const packedToId = new Map<number, number>()
  const entityToId = new Map<string, number>()
  const entityIdByPixel = new Uint8Array(pixelCount)
  const entitiesById: string[] = ['']

  for (let pixelIndex = 0; pixelIndex < pixelCount; pixelIndex += 1) {
    const rgbaIndex = pixelIndex * 4
    const packed = packRgbKey(pixels[rgbaIndex]!, pixels[rgbaIndex + 1]!, pixels[rgbaIndex + 2]!)
    let entityId = packedToId.get(packed)
    if (entityId === undefined) {
      const entity = packedColorToEntity.get(packed)
      if (!entity) {
        packedToId.set(packed, 0)
        continue
      }

      const existingId = entityToId.get(entity)
      if (existingId != null) {
        entityId = existingId
      } else {
        entityId = entitiesById.length
        if (entityId > 255) {
          throw new Error('[world] too many object-map entities for Uint8 nav-mesh (max 255)')
        }
        entityToId.set(entity, entityId)
        entitiesById.push(entity)
      }
      packedToId.set(packed, entityId)
    }

    if (entityId) entityIdByPixel[pixelIndex] = entityId
  }

  return { entityIdByPixel, entitiesById }
}
