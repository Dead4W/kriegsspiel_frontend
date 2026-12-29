/** Width of one snow column in CSS pixels. */
export const COLUMN_WIDTH = 2

/** Steepest height difference between neighbouring columns before the snow slides. */
const MAX_STEP = 1.6
const LANDING_RADIUS = 5

/** Snow lying on an uneven edge: a row of column heights. */
export class SnowPile {
  heights = new Float32Array(0)
  /** How far each column of the edge lies below its top; Infinity where there is no edge. */
  drops = new Float32Array(0)
  private caps = new Float32Array(0)

  constructor(private readonly maxHeight: number) {}

  /**
   * Fits the pile to the edge, stretching the snow that already lies there.
   * Snow does not hold where the edge is steeper than `maxSlope`.
   */
  reshape(drops: Float32Array, maxSlope = Infinity) {
    const count = drops.length
    const old = this.heights
    this.drops = Float32Array.from(drops)

    // Distance to the nearest place where the snow has nothing to lie on.
    const room = Float32Array.from(drops, (drop, i) => {
      if (i === 0 || i === count - 1 || !Number.isFinite(drop)) return 0
      const step = Math.max(Math.abs(drop - drops[i - 1]!), Math.abs(drop - drops[i + 1]!))
      return step > maxSlope * COLUMN_WIDTH && Number.isFinite(step) ? 0 : Infinity
    })
    for (let i = 1; i < count; i++) room[i] = Math.min(room[i]!, room[i - 1]! + COLUMN_WIDTH)
    for (let i = count - 2; i >= 0; i--) room[i] = Math.min(room[i]!, room[i + 1]! + COLUMN_WIDTH)

    // The snow thins out towards the edges and is slightly uneven in between.
    this.caps = room.map((distance, i) => {
      const x = i * COLUMN_WIDTH
      const edge = Math.min(1, distance / (this.maxHeight * 1.5))
      const waves = 0.82 + 0.12 * Math.sin(x * 0.031 + count) + 0.06 * Math.sin(x * 0.083)
      return this.maxHeight * Math.sqrt(edge) * waves
    })
    this.heights = this.caps.map((cap, i) =>
      old.length ? Math.min(cap, old[Math.round((i / (count - 1)) * (old.length - 1))]!) : 0,
    )
  }

  /** Where the snow surface is at `x`, relative to the top of the edge. */
  surfaceAt(x: number): number {
    const i = Math.round(x / COLUMN_WIDTH)
    return (this.drops[i] ?? Infinity) - (this.heights[i] ?? 0)
  }

  /** Adds a flake of `volume` square pixels around `x`. */
  land(x: number, volume: number) {
    const center = Math.round(x / COLUMN_WIDTH)
    const peak = volume / (LANDING_RADIUS * COLUMN_WIDTH)
    for (let d = -LANDING_RADIUS; d <= LANDING_RADIUS; d++) {
      const i = center + d
      if (i < 0 || i >= this.heights.length) continue
      const added = peak * (1 - Math.abs(d) / LANDING_RADIUS)
      this.heights[i] = Math.min(this.caps[i]!, this.heights[i]! + added)
    }
    this.settle()
  }

  /** Clears the snow between two points and returns the removed volume. */
  sweep(from: number, to: number): number {
    const first = Math.max(0, Math.ceil(from / COLUMN_WIDTH))
    const last = Math.min(this.heights.length - 1, Math.floor(to / COLUMN_WIDTH))
    let removed = 0
    for (let i = first; i <= last; i++) {
      removed += this.heights[i]! * COLUMN_WIDTH
      this.heights[i] = 0
    }
    if (removed > 0) this.settle()
    return removed
  }

  private settle() {
    const h = this.heights
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 1; i < h.length; i++) {
        const diff = h[i]! - h[i - 1]!
        const excess = Math.abs(diff) - MAX_STEP
        if (excess <= 0) continue
        const moved = (excess / 2) * Math.sign(diff)
        h[i] = Math.min(this.caps[i]!, h[i]! - moved)
        h[i - 1] = Math.min(this.caps[i - 1]!, h[i - 1]! + moved)
      }
    }
  }
}
