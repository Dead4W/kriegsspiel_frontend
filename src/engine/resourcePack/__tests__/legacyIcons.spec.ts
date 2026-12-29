import { describe, expect, it } from 'vitest'
import type { ResourcePack } from '@/engine/assets/resourcepack'
import { getEnvironmentIcon } from '@/engine/resourcePack/environment'
import { getFormationIcon } from '@/engine/resourcePack/formations'

const pack = {
  formations: {
    types: [
      { id: 'column', icon: 'C' },
      { id: 'springing', icon: 'X' },
      { id: 'custom', icon: 'C' },
    ],
  },
  environment: {
    states: [
      { id: 'in_forest', icon: '🌲' },
      { id: 'in_house', icon: '🏰' },
    ],
  },
} as unknown as ResourcePack

describe('legacy resource pack icons', () => {
  it('replaces the old default icons', () => {
    expect(getFormationIcon('column', pack)).toBe('/assets/icons/formation/column.svg')
    expect(getEnvironmentIcon('in_forest', pack)).toBe('/assets/icons/env/forest.svg')
  })

  it("keeps the pack author's own icons", () => {
    expect(getFormationIcon('springing', pack)).toBe('X')
    expect(getFormationIcon('custom', pack)).toBe('C')
    expect(getEnvironmentIcon('in_house', pack)).toBe('🏰')
  })
})
