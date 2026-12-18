// The engine barrel has to be initialized first: baseUnit and the engine index
// import each other, and the app happens to load the index first.
import '@/engine'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Team } from '@/enums/teamKeys'
import { RoomGameStage } from '@/enums/roomStage'
import { world } from '@/engine/world/world'
import type { BaseUnit } from '@/engine/units/baseUnit'
import type { unitstate } from '@/engine/units/types'
import { AttackCommand, type AttackCommandState } from '@/engine/units/commands/attackCommand'
import { processUnitCommands } from '@/engine/world/runTurnStep'
import defaultResourcePack from '../../../../../public/assets/default_resourcepack.json'

const MAP_WIDTH = 5000
const MAP_HEIGHT = 1000
const LANE_Y = 400

let instance: world

function createUnit(overrides: Partial<unitstate> = {}): BaseUnit {
  return instance.units.upsert({
    id: 'unit-1',
    type: 'infantry',
    team: Team.RED,
    pos: { x: 0, y: LANE_Y },
    ...overrides,
  } as unitstate)
}

function attackTargets(unit: BaseUnit): string[] {
  const command = unit.getCommands().find((entry) => entry.type === 'attack')
  if (!command) return []
  return (command.getState().state as AttackCommandState).targets
}

function attackFormula(attackerId: string, targetId: string): string | undefined {
  const entry = [...instance.logs.value].reverse().find((log) => {
    const units = log.tokens.filter((token) => token.t === 'unit')
    return units[0]?.t === 'unit'
      && units[0].u === attackerId
      && units[1]?.t === 'unit'
      && units[1].u === targetId
  })
  const formula = entry?.tokens.find((token) => token.t === 'formula')
  return formula?.t === 'formula' ? formula.v : undefined
}

beforeEach(() => {
  window.ROOM_PARAMS = {}
  window.ROOM_SETTINGS = {} as unknown as typeof window.ROOM_SETTINGS
  window.PLAYER = { name: 'red', team: Team.RED }
  window.RESOURCEPACK = defaultResourcePack as unknown as typeof window.RESOURCEPACK

  instance = new world({
    imageUrl: '',
    heightMapUrl: '',
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    metersPerPixel: 1,
  })
  instance.stage = RoomGameStage.WAR
  window.ROOM_WORLD = instance as unknown as typeof window.ROOM_WORLD
})

describe('auto-attack target selection', () => {
  it('returns fire at an unseen unit that is shooting, and keeps visible enemies', () => {
    const defender = createUnit({
      id: 'defender',
      team: Team.RED,
      pos: { x: 0, y: LANE_Y },
      autoAttack: true,
    })
    const visible = createUnit({
      id: 'visible',
      team: Team.BLUE,
      pos: { x: 400, y: LANE_Y },
    })
    const hiddenShooter = createUnit({
      id: 'hidden-shooter',
      team: Team.BLUE,
      pos: { x: 1500, y: LANE_Y },
    })
    const idleHidden = createUnit({
      id: 'idle-hidden',
      team: Team.BLUE,
      pos: { x: 1600, y: LANE_Y + 40 },
    })
    const artillery = createUnit({
      id: 'artillery',
      type: 'artillery',
      team: Team.BLUE,
      pos: { x: 2200, y: LANE_Y },
      autoAttack: true,
    })

    hiddenShooter.setCommands([
      new AttackCommand({
        targets: [defender.id],
        damageModifier: 1,
        abilities: [],
        inaccuracyPoint: null,
      }),
    ])
    artillery.setCommands([
      new AttackCommand({
        targets: [],
        damageModifier: 1,
        abilities: ['inaccuracy_fire'],
        inaccuracyPoint: { x: defender.pos.x, y: defender.pos.y },
      }),
    ])

    processUnitCommands(instance, 60)

    expect(attackTargets(defender)).toEqual([visible.id, hiddenShooter.id])
    expect(attackTargets(defender)).not.toContain(idleHidden.id)
    expect(attackTargets(defender)).not.toContain(artillery.id)
    expect(attackFormula(defender.id, hiddenShooter.id)).toContain('noDirectView(0.30)')
    expect(attackFormula(defender.id, visible.id)).not.toContain('noDirectView')
    expect(attackFormula(hiddenShooter.id, defender.id)).toContain('noDirectView(0.30)')
    expect(attackFormula(artillery.id, defender.id) ?? '').not.toContain('noDirectView')
  })

  it('returns fire when an unseen enemy on auto-attack can see this unit', () => {
    const defender = createUnit({
      id: 'defender',
      team: Team.RED,
      pos: { x: 0, y: LANE_Y },
      autoAttack: true,
    })
    const shooter = createUnit({
      id: 'shooter',
      team: Team.BLUE,
      pos: { x: 1500, y: LANE_Y },
      autoAttack: true,
    })
    shooter.stats = { ...shooter.stats, visionRange: 3000 }

    processUnitCommands(instance, 60)

    expect(attackTargets(shooter)).toContain(defender.id)
    expect(attackTargets(defender)).toEqual([shooter.id])
    expect(attackFormula(defender.id, shooter.id)).toContain('noDirectView(0.30)')
    expect(attackFormula(shooter.id, defender.id)).not.toContain('noDirectView')
  })

  it('does not return fire at a shooter who is aiming at someone closer', () => {
    const shooter = createUnit({
      id: 'shooter',
      team: Team.BLUE,
      pos: { x: 500, y: LANE_Y },
      autoAttack: true,
    })
    shooter.stats = { ...shooter.stats, visionRange: 3000 }

    const engaged = [1100, 1250, 1400].map((dx, index) =>
      createUnit({
        id: `engaged-${index}`,
        team: Team.RED,
        pos: { x: shooter.pos.x + dx, y: LANE_Y + 30 },
        autoAttack: true,
      }),
    )
    const spared = createUnit({
      id: 'spared',
      team: Team.RED,
      pos: { x: shooter.pos.x + 1600, y: LANE_Y + 30 },
      autoAttack: true,
    })

    processUnitCommands(instance, 60)

    for (const unit of engaged) {
      expect(attackTargets(unit)).toContain(shooter.id)
    }
    expect(attackTargets(spared)).not.toContain(shooter.id)
    expect(attackTargets(shooter)).toEqual([...engaged.map((unit) => unit.id), spared.id])
  })
})

describe('direct fire without line of sight', () => {
  it('multiplies damage by 0.3 when the target is not in direct view', () => {
    const attacker = createUnit({
      id: 'attacker',
      team: Team.RED,
      pos: { x: 0, y: LANE_Y },
    })
    const target = createUnit({
      id: 'target',
      team: Team.BLUE,
      pos: { x: 400, y: LANE_Y },
    })
    const command = new AttackCommand({
      targets: [target.id],
      damageModifier: 1,
      abilities: [],
      inaccuracyPoint: null,
    })
    const view = vi.spyOn(instance.units, 'getDirectView')

    view.mockReturnValue([target])
    const hp = target.hp
    command.update(attacker, 60)
    const seenDamage = hp - target.hp

    target.hp = hp
    view.mockReturnValue([])
    command.update(attacker, 60)
    const unseenDamage = hp - target.hp

    expect(seenDamage).toBeGreaterThan(0)
    expect(unseenDamage).toBeCloseTo(seenDamage * 0.3, 5)
    expect(attackFormula(attacker.id, target.id)).toContain('noDirectView(0.30)')
  })

  it('leaves artillery area fire on its own hit model', () => {
    const artillery = createUnit({
      id: 'artillery',
      type: 'artillery',
      team: Team.RED,
      pos: { x: 0, y: LANE_Y },
    })
    const target = createUnit({
      id: 'target',
      team: Team.BLUE,
      pos: { x: 500, y: LANE_Y },
    })
    vi.spyOn(instance.units, 'getDirectView').mockReturnValue([])

    new AttackCommand({
      targets: [],
      damageModifier: 1,
      abilities: ['inaccuracy_fire'],
      inaccuracyPoint: { ...target.pos },
    }).update(artillery, 60)

    expect(attackFormula(artillery.id, target.id)).toBeDefined()
    expect(attackFormula(artillery.id, target.id)).not.toContain('noDirectView')
  })
})
