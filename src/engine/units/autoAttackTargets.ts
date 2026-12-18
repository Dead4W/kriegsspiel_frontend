import type { world } from '@/engine/world/world.ts'
import type { BaseUnit } from '@/engine/units/baseUnit.ts'
import { UnitCommandTypes } from '@/engine/units/enums/UnitCommandTypes.ts'
import { AttackCommand, type AttackCommandState } from '@/engine/units/commands/attackCommand.ts'
import { getInaccuracyAbility } from '@/engine/resourcePack/abilities.ts'

function isArtilleryAttack(unit: BaseUnit, state: AttackCommandState): boolean {
  if (state.inaccuracyPoint == null) return false
  const abilities = state.abilities.filter((ability) => unit.abilities.includes(ability))
  return getInaccuracyAbility(abilities) != null
}

function attackCommandsOf(unit: BaseUnit): AttackCommand[] {
  return unit.getCommands().filter((command) => command.type === UnitCommandTypes.Attack) as AttackCommand[]
}

/**
 * Who this unit shoots with direct fire before return fire is added.
 * Area fire (inaccuracy) is artillery and does not pick a unit.
 */
export function directFireTargetIds(unit: BaseUnit, worldInstance: world): string[] {
  if (!unit.alive || unit.isRetreat) return []

  const attackCommands = attackCommandsOf(unit)
  const blocksAutoRetarget = attackCommands.some(
    (command) => command.getState().state.inaccuracyPoint != null,
  )

  if (unit.autoAttack && !blocksAutoRetarget) {
    const visibleEnemyIds = worldInstance.units
      .getDirectView(unit)
      .filter((other) => other.alive && !other.isRetreat && other.team !== unit.team)
      .map((other) => other.id)
    return priorityTargetIds(unit, visibleEnemyIds)
  }

  const ids = new Set<string>()
  for (const command of attackCommands) {
    const state = command.getState().state
    if (isArtilleryAttack(unit, state)) continue
    for (const target of command.getPriorityTargets(unit)) ids.add(target.id)
  }
  return [...ids]
}

function priorityTargetIds(unit: BaseUnit, targetIds: string[]): string[] {
  if (targetIds.length === 0) return []
  return new AttackCommand({
    targets: targetIds,
    damageModifier: 1,
    abilities: [],
    inaccuracyPoint: null,
  })
    .getPriorityTargets(unit)
    .map((target) => target.id)
}

/** Target id → units that directly fire at that target this step. */
export function incomingDirectFireByTarget(
  worldInstance: world,
  units: readonly BaseUnit[],
): Map<string, string[]> {
  const incoming = new Map<string, string[]>()
  for (const unit of units) {
    for (const targetId of directFireTargetIds(unit, worldInstance)) {
      const shooters = incoming.get(targetId)
      if (shooters) shooters.push(unit.id)
      else incoming.set(targetId, [unit.id])
    }
  }
  return incoming
}

function inAttackRange(unit: BaseUnit, other: BaseUnit): boolean {
  const dx = other.pos.x - unit.pos.x
  const dy = other.pos.y - unit.pos.y
  return dx * dx + dy * dy <= unit.attackRange * unit.attackRange
}

/** Visible enemies, plus enemies who are shooting this unit even if they are unseen. */
export function withReturnFireTargets(
  unit: BaseUnit,
  visibleEnemyIds: readonly string[],
  shooterIds: readonly string[] | undefined,
  worldInstance: world,
): string[] {
  const targets = [...visibleEnemyIds]
  const seen = new Set(visibleEnemyIds)
  if (!shooterIds?.length) return targets

  for (const shooterId of shooterIds) {
    if (seen.has(shooterId) || shooterId === unit.id) continue
    const shooter = worldInstance.units.get(shooterId)
    if (!shooter || !shooter.alive || shooter.isRetreat) continue
    if (shooter.team === unit.team) continue
    if (!inAttackRange(unit, shooter)) continue
    seen.add(shooterId)
    targets.push(shooterId)
  }
  return targets
}
