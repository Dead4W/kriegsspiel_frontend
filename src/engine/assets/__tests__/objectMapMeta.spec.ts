import { describe, expect, it } from "vitest"
import { slimObjectMapMeta } from "@/engine/assets/objectMapMeta"

describe("slimObjectMapMeta", () => {
  it("keeps entity colors and time from the source metadata", () => {
    const slim = slimObjectMapMeta({
      image: "/tmp/map.jpeg",
      entity_to_color: {
        road: [107.4, 20.2, 255],
        broken: [1, 2],
      },
      sunTime: 14,
    })

    expect(slim).toEqual({
      entity_to_color: {
        road: [107, 20, 255],
      },
      time: 14,
    })
  })
})
