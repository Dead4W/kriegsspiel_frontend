import '@/engine'
import { beforeEach, describe, expect, it } from 'vitest'
import { Team } from '@/enums/teamKeys'
import { RoomGameStage } from '@/enums/roomStage'
import { ROOM_SETTING_KEYS } from '@/enums/roomSettingsKeys'
import { world } from '@/engine/world/world'
import type { OutMessage } from '@/api/socket'
import type { BaseUnit } from '@/engine/units/baseUnit'
import type { unitstate } from '@/engine/units/types'
import { AttackCommand } from '@/engine/units/commands/attackCommand'
import { isSuppressionShown } from '@/engine/units/suppression'
import { processUnitCommands } from '@/engine/world/runTurnStep'
import { emitTurnStatePackets } from '@/engine/world/turnDirectView'
import defaultResourcePack from '../../../../public/assets/default_resourcepack.json'

let instance: world

function createUnit(id: string, type: string, team: Team, x: number, y = 400): BaseUnit {
  return instance.units.upsert({ id, type, team, pos: { x, y } } as unitstate)
}

function attack(attacker: BaseUnit, target: BaseUnit) {
  attacker.setCommands([
    new AttackCommand({
      targets: [target.id],
      damageModifier: 1,
      abilities: [],
      inaccuracyPoint: null,
    }),
  ])
}

function redPackets() {
  const packets: OutMessage[] = []
  emitTurnStatePackets(instance, undefined, packets)
  const units = packets.find((p) => p.type === 'direct_view' && p.team === Team.RED)
  const objects = packets.find((p) => p.type === 'direct_view_objects' && p.team === Team.RED)
  if (units?.type !== 'direct_view' || objects?.type !== 'direct_view_objects') throw new Error()
  return { units: units.data.map((entry) => entry.unit), objects: objects.data }
}

beforeEach(() => {
  window.ROOM_PARAMS = {}
  window.ROOM_SETTINGS = {
    [ROOM_SETTING_KEYS.GENERAL_VISION_UPDATE]: true,
  } as unknown as typeof window.ROOM_SETTINGS
  window.PLAYER = { name: 'admin', team: Team.ADMIN }
  window.RESOURCEPACK = defaultResourcePack as unknown as typeof window.RESOURCEPACK
  instance = new world({
    imageUrl: '',
    heightMapUrl: '',
    width: 3000,
    height: 1000,
    metersPerPixel: 1,
  })
  instance.stage = RoomGameStage.WAR
  window.ROOM_WORLD = instance as unknown as typeof window.ROOM_WORLD
})

describe('suppression state', () => {
  // A gatling (damage 16) is over the infantry threshold (10), infantry is not over the gatling's.
  function setup() {
    createUnit('general', 'general', Team.RED, 1000)
    const gatling = createUnit('gatling', 'gatling', Team.RED, 1100)
    const infantry = createUnit('infantry', 'infantry', Team.BLUE, 1800)
    attack(gatling, infantry)
    attack(infantry, gatling)
    return { gatling, infantry }
  }

  it('is set by the turn, stops the shot and is sent with direct view', () => {
    const { gatling, infantry } = setup()
    expect(redPackets().objects).toHaveLength(1)

    processUnitCommands(instance, 1)

    expect(infantry.isSuppressed).toBe(true)
    expect(gatling.isSuppressed).toBe(false)
    expect(gatling.hp).toBe(gatling.stats.maxHp)

    const { units, objects } = redPackets()
    expect(units.find((unit) => unit.id === infantry.id)?.isSuppressed).toBe(true)
    expect(units.find((unit) => unit.id === gatling.id)?.isSuppressed).toBe(false)
    expect(objects).toHaveLength(0)
  })

  it('ends when the fire stops', () => {
    const { gatling, infantry } = setup()
    processUnitCommands(instance, 1)
    gatling.setCommands([])
    processUnitCommands(instance, 1)
    expect(infantry.isSuppressed).toBe(false)
  })

  it('does not mark a unit that never shoots as suppressed', () => {
    const messenger = createUnit('messenger', 'messenger', Team.RED, 1000)
    processUnitCommands(instance, 1)
    expect(messenger.isSuppressed).toBe(false)
  })

  it('is shown to players only in direct view', () => {
    const unit = createUnit('infantry', 'infantry', Team.RED, 1000)
    unit.isSuppressed = true
    unit.directView = false
    expect(isSuppressionShown(unit)).toBe(true)

    window.PLAYER = { name: 'red', team: Team.RED }
    expect(isSuppressionShown(unit)).toBe(false)
    unit.directView = true
    expect(isSuppressionShown(unit)).toBe(true)
  })
})
