import '@/engine'
import { beforeEach, describe, expect, it } from 'vitest'
import { Team } from '@/enums/teamKeys'
import { world } from '@/engine/world/world'
import type { BaseUnit } from '@/engine/units/baseUnit'
import type { unitstate } from '@/engine/units/types'
import {
  damageToIntensity,
  damageToObservedIntensity,
  estimateAttackDamage,
} from '@/engine/units/attackIntensity'
import defaultResourcePack from '../../../../public/assets/default_resourcepack.json'

let instance: world
const order = { damageModifier: 1 }
const near = { x: 200, y: 400 }

function createUnit(overrides: Partial<unitstate> = {}): BaseUnit {
  return instance.units.upsert({
    id: 'unit-1',
    type: 'infantry',
    team: Team.RED,
    pos: { x: 0, y: 400 },
    ...overrides,
  } as unitstate)
}

beforeEach(() => {
  window.ROOM_PARAMS = {}
  window.ROOM_SETTINGS = {} as unknown as typeof window.ROOM_SETTINGS
  window.PLAYER = { name: 'red', team: Team.RED }
  window.RESOURCEPACK = defaultResourcePack as unknown as typeof window.RESOURCEPACK
  instance = new world({
    imageUrl: '',
    heightMapUrl: '',
    width: 5000,
    height: 1000,
    metersPerPixel: 1,
  })
  window.ROOM_WORLD = instance as unknown as typeof window.ROOM_WORLD
})

describe('attack intensity', () => {
  it('drops with distance, losses and split fire', () => {
    const fresh = createUnit()
    const worn = createUnit({ id: 'worn', hp: 16 })
    const base = estimateAttackDamage(fresh, order, near)

    expect(base).toBeGreaterThan(0)
    expect(estimateAttackDamage(fresh, order, { x: 900, y: 400 })).toBeLessThan(base)
    expect(estimateAttackDamage(worn, order, near)).toBeCloseTo(base / 4)
    expect(estimateAttackDamage(fresh, order, near, 2)).toBeCloseTo(base / 2)
    expect(estimateAttackDamage(fresh, { damageModifier: 0 }, near)).toBe(0)
  })

  it('maps damage to a growing 0..1 value', () => {
    expect(damageToIntensity(0)).toBe(0)
    expect(damageToIntensity(NaN)).toBe(0)
    expect(damageToIntensity(16)).toBeGreaterThan(damageToIntensity(1))
    expect(damageToIntensity(1000)).toBe(1)
  })

  it('gives observers only coarse levels', () => {
    expect(damageToObservedIntensity(0)).toBe(0)
    expect(damageToObservedIntensity(0.01)).toBe(0.25)
    expect(damageToObservedIntensity(1)).toBe(damageToObservedIntensity(1.2))
  })
})
