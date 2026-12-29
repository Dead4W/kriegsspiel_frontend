import type { uuid } from '@/engine'
import { BaseUnit } from '@/engine/units/baseUnit.ts'
import type { AttackCommand } from '@/engine/units/commands/attackCommand.ts'
import { UnitCommandTypes } from '@/engine/units/enums/UnitCommandTypes.ts'
import { computeInaccuracyRadius } from '@/engine/units/modifiers/UnitInaccuracyModifier.ts'
import { getInaccuracyAbility } from '@/engine/resourcePack/abilities.ts'
import { getUnitNumberParam } from '@/engine/resourcePack/units.ts'
import { Team } from '@/enums/teamKeys'

export const SUPPRESSION_ICON = '🚫'

/** Null when suppression is off for this unit type. */
function getSuppressionThreshold(unit: BaseUnit): number | null {
  const threshold = getUnitNumberParam(unit.type, 'suppressionThreshold')
  return threshold == null || threshold < 0 ? null : threshold
}

/** Adds suppression caused by one attacker to `totals`, only for units from `targets`. */
function addSuppressionFrom(attacker: BaseUnit, targets: BaseUnit[], totals: Map<uuid, number>) {
  if (!attacker.alive || attacker.isRetreat) return

  const add = (target: BaseUnit, amount: number) => {
    totals.set(target.id, (totals.get(target.id) ?? 0) + amount)
  }

  for (const command of attacker.getCommands()) {
    if (command.type !== UnitCommandTypes.Attack) continue
    const attack = command as AttackCommand
    const state = attack.getState().state

    const hpFactor = attacker.stats.maxHp > 0 ? attacker.hp / attacker.stats.maxHp : 0
    const suppression = attacker.damage * hpFactor * state.damageModifier
    if (!(suppression > 0)) continue

    const point = state.inaccuracyPoint
    if (point) {
      const ability = getInaccuracyAbility(
        state.abilities.filter((entry) => attacker.abilities.includes(entry)),
      )
      if (!ability) continue
      const radius =
        computeInaccuracyRadius(attacker, point) * (state.radiusModifier ?? 1) * ability.radiusMult
      if (radius <= 0) continue

      const hitFactor = (BaseUnit.COLLISION_RANGE_METERS / 2) ** 2 / (radius * radius)
      for (const target of targets) {
        if (target.team === attacker.team) continue
        const distance =
          Math.hypot(target.pos.x - point.x, target.pos.y - point.y)
          * window.ROOM_WORLD.map.metersPerPixel
        if (distance <= radius) add(target, suppression * hitFactor)
      }
      continue
    }

    const attackedIds = new Set(attack.getPriorityTargets(attacker).map((unit) => unit.id))
    if (!attackedIds.size) continue
    for (const target of targets) {
      if (target.team === attacker.team || !attackedIds.has(target.id)) continue
      add(target, suppression / attackedIds.size)
    }
  }
}

/** Whether incoming fire keeps the unit from shooting right now. */
export function isFireSuppressed(unit: BaseUnit): boolean {
  const threshold = getSuppressionThreshold(unit)
  if (threshold == null) return false

  const totals = new Map<uuid, number>()
  for (const attacker of window.ROOM_WORLD.units.list()) {
    addSuppressionFrom(attacker, [unit], totals)
  }
  return (totals.get(unit.id) ?? 0) >= threshold
}

/** Stores the suppression state on every unit. Belongs to the side that runs the turn. */
export function refreshSuppressionStates(units: BaseUnit[]) {
  const targets = units.filter((unit) => unit.alive)
  const totals = new Map<uuid, number>()
  for (const attacker of units) addSuppressionFrom(attacker, targets, totals)

  for (const unit of units) {
    const threshold = getSuppressionThreshold(unit)
    const total = totals.get(unit.id) ?? 0
    // A zero threshold means "never shoots", not "always under fire".
    const next = unit.alive && threshold != null && total > 0 && total >= threshold
    if (unit.isSuppressed === next) continue
    unit.isSuppressed = next
    unit.setDirty()
  }
}

/** Suppression this client may show: players know it only for units in direct view. */
export function isSuppressionShown(unit: BaseUnit): boolean {
  if (!unit.isSuppressed || !unit.alive) return false
  const team = window.PLAYER.team
  return (team !== Team.RED && team !== Team.BLUE) || unit.directView
}
