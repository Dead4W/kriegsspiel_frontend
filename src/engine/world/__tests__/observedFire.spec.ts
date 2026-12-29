import '@/engine'
import { beforeEach, describe, expect, it } from 'vitest'
import { Team } from '@/enums/teamKeys'
import { ROOM_SETTING_KEYS } from '@/enums/roomSettingsKeys'
import { world } from '@/engine/world/world'
import type { OutMessage } from '@/api/socket'
import type { DirectViewAttackLineObject } from '@/engine/types/directViewObjects'
import type { BaseUnit } from '@/engine/units/baseUnit'
import type { unitstate } from '@/engine/units/types'
import { AttackCommand } from '@/engine/units/commands/attackCommand'
import { emitTurnStatePackets } from '@/engine/world/turnDirectView'
import defaultResourcePack from '../../../../public/assets/default_resourcepack.json'

let instance: world

function createUnit(id: string, team: Team, x: number, y: number, extra: Partial<unitstate> = {}) {
  return instance.units.upsert({
    id,
    type: 'infantry',
    team,
    pos: { x, y },
    ...extra,
  } as unitstate)
}

function attack(attacker: BaseUnit, targets: BaseUnit[]) {
  attacker.setCommands([
    new AttackCommand({
      targets: targets.map((target) => target.id),
      damageModifier: 1,
      abilities: [],
      inaccuracyPoint: null,
    }),
  ])
}

function redLines(): DirectViewAttackLineObject[] {
  const packets: OutMessage[] = []
  emitTurnStatePackets(instance, undefined, packets)
  const packet = packets.find(
    (entry) => entry.type === 'direct_view_objects' && entry.team === Team.RED,
  )
  if (packet?.type !== 'direct_view_objects') throw new Error('no direct view objects')
  return packet.data.filter((object) => object.type === 'attack_line')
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
    width: 6000,
    height: 4000,
    metersPerPixel: 1,
  })
  window.ROOM_WORLD = instance as unknown as typeof window.ROOM_WORLD
})

describe('observed enemy fire', () => {
  it('shows fire on every unit under attack', () => {
    createUnit('general', Team.RED, 1000, 2000, { type: 'general' } as Partial<unitstate>)
    const targets = [1800, 2000, 2200].map((y, i) => createUnit(`red-${i}`, Team.RED, 1500, y))
    attack(createUnit('enemy', Team.BLUE, 2600, 2000), targets)

    const lines = redLines()
    expect(lines).toHaveLength(3)
    expect(lines.map((line) => line.data.to)).toEqual(
      expect.arrayContaining(targets.map((target) => target.pos)),
    )
    expect(lines.every((line) => line.data.impact && !line.data.muzzle)).toBe(true)
  })

  it('does not reveal how many hidden enemies are shooting', () => {
    createUnit('general', Team.RED, 1000, 2000, { type: 'general' } as Partial<unitstate>)
    const target = createUnit('red', Team.RED, 1500, 2000)

    for (let count = 1; count <= 6; count++) {
      // A 550 m front, just outside the vision of the general.
      attack(createUnit(`enemy-${count}`, Team.BLUE, 2900, 1700 + count * 110), [target])
      const lines = redLines()
      expect(lines).toHaveLength(1)
      expect(JSON.stringify(lines)).not.toContain('enemy')
    }
  })

  it('draws visible shooters from their real position', () => {
    createUnit('general', Team.RED, 1000, 2000, { type: 'general' } as Partial<unitstate>)
    const target = createUnit('red', Team.RED, 1200, 2000)
    const enemies = [1900, 2100].map((y, i) => createUnit(`enemy-${i}`, Team.BLUE, 1600, y))
    enemies.forEach((enemy) => attack(enemy, [target]))

    const lines = redLines()
    expect(lines).toHaveLength(2)
    expect(lines.map((line) => line.data.from)).toEqual(enemies.map((enemy) => enemy.pos))
    expect(lines.every((line) => line.data.muzzle)).toBe(true)
  })

  it('keeps personal maps apart', () => {
    window.ROOM_SETTINGS[ROOM_SETTING_KEYS.IS_PLAYER_ROOM_MAP] = true
    createUnit('g1', Team.RED, 1000, 2000, { type: 'general', roomMapUserId: 1 } as Partial<unitstate>)
    createUnit('g2', Team.RED, 1000, 3400, { type: 'general', roomMapUserId: 2 } as Partial<unitstate>)
    const target = createUnit('red', Team.RED, 1200, 2600)
    attack(createUnit('enemy', Team.BLUE, 1700, 1900), [target])

    const lines = redLines()
    const seenBy = (userId: number) =>
      lines.filter((line) => line.seenRoomUserIds?.includes(userId))

    expect(lines.every((line) => line.seenRoomUserIds?.length === 1)).toBe(true)
    expect(seenBy(1).some((line) => line.data.muzzle)).toBe(true)
    expect(JSON.stringify(seenBy(2))).not.toContain('enemy')
  })
})
