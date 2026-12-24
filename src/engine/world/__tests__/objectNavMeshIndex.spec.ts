import { describe, expect, it } from "vitest"
import { indexObjectMapPixels, packRgbKey } from "@/engine/world/objectNavMeshIndex"

describe("indexObjectMapPixels", () => {
  it("maps packed RGB colors to stable entity ids", () => {
    const pixels = new Uint8ClampedArray([
      10, 20, 30, 255,
      0, 0, 0, 255,
      10, 20, 30, 255,
      40, 50, 60, 255,
    ])
    const colorToEntity = new Map<string, string>([
      ["10,20,30", "forest"],
      ["40,50,60", "water"],
    ])

    const indexed = indexObjectMapPixels(pixels, 4, colorToEntity)

    expect(indexed.entitiesById).toEqual(["", "forest", "water"])
    expect(Array.from(indexed.entityIdByPixel)).toEqual([1, 0, 1, 2])
    expect(packRgbKey(10, 20, 30)).toBe((10 << 16) | (20 << 8) | 30)
  })
})
