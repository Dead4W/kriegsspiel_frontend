import { describe, expect, it } from 'vitest'
import { isNewYearSeason } from '../newYearSeason'

describe('isNewYearSeason', () => {
  it.each([
    [new Date(2026, 11, 19, 23, 59), false],
    [new Date(2026, 11, 20), true],
    [new Date(2026, 11, 31), true],
    [new Date(2027, 0, 7, 23, 59), true],
    [new Date(2027, 0, 8), false],
    [new Date(2026, 6, 25), false],
  ])('%s -> %s', (date, expected) => {
    expect(isNewYearSeason(date)).toBe(expected)
  })
})
