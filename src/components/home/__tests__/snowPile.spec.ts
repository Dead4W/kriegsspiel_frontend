import { describe, expect, it } from 'vitest'
import { SnowPile } from '../snowPile'
import { boxDrops } from '../snowShapes'

function snowyPile() {
  const pile = new SnowPile(10)
  pile.reshape(boxDrops(200, 8))
  for (let round = 0; round < 60; round++) {
    for (let x = 0; x <= 200; x += 5) pile.land(x, 30)
  }
  return pile
}

describe('SnowPile', () => {
  it('piles up to the height limit', () => {
    const pile = snowyPile()
    expect(pile.heights[50]).toBeGreaterThan(6)
    expect(Math.max(...pile.heights)).toBeLessThanOrEqual(10)
  })

  it('clears only the swept part', () => {
    const pile = snowyPile()
    const before = pile.heights[10]
    expect(pile.sweep(80, 120)).toBeGreaterThan(0)
    expect(pile.heights[50]).toBe(0)
    expect(pile.heights[10]).toBeCloseTo(before!)
  })

  it('keeps the snow when the element changes its width', () => {
    const pile = snowyPile()
    pile.reshape(boxDrops(300, 8))
    expect(pile.heights).toHaveLength(151)
    expect(pile.heights[75]).toBeGreaterThan(6)
  })

  it('does not hold snow in gaps and on steep places', () => {
    const pile = new SnowPile(10)
    const drops = new Float32Array(100)
    drops.fill(Infinity, 40, 50)
    drops.fill(30, 70)
    pile.reshape(drops, 0.8)
    for (let round = 0; round < 60; round++) {
      for (let x = 0; x < 200; x += 5) pile.land(x, 30)
    }
    expect(Math.max(...pile.heights.slice(40, 50))).toBe(0)
    expect(pile.surfaceAt(90)).toBe(Infinity)
    expect(pile.heights[70]).toBe(0)
    expect(pile.heights[20]).toBeGreaterThan(6)
    expect(pile.heights[85]).toBeGreaterThan(6)
  })
})
