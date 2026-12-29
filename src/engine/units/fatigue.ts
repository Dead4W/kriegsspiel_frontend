import { clamp } from '@/engine/math'
import { getFatigueConfig } from '@/engine/resourcePack/fatigue'
import { getEnvironmentNumberParam } from '@/engine/resourcePack/environment'
import { getFormationFatigueRecoveryMult, getFormationMultipliers } from '@/engine/resourcePack/formations'
import { getCurrentMove, getOngoingFormationChange } from '@/engine/units/formationChange'
import { getUnitNumberParam } from '@/engine/resourcePack/units'
import { getAbilityMultipliers } from '@/engine/units/modifiers/UnitAbilityModifiers'
import type { BaseUnit } from '@/engine/units/baseUnit'
import { UnitCommandTypes } from '@/engine/units/enums/UnitCommandTypes'
import type { FormationType } from '@/engine/units/types'

export type FatigueStep = {
  didMove: boolean
  isAttacking: boolean
  moveAbilityIds?: string[]
  attackAbilityIds?: string[]
  /**
   * Charge the formation named here rather than the one the unit is in. Lets
   * the cost of a march be priced before the order to adopt that formation is
   * sent, which is the only moment the choice can still be made.
   */
  formation?: FormationType
}

function multiplyEnvironmentParam(unit: BaseUnit, key: string): number {
  return unit.envState.reduce((total, state) => {
    const value = getEnvironmentNumberParam(state, key)
    return value != null && value >= 0 ? total * value : total
  }, 1)
}

function getAbilityFatigueMultiplier(unit: BaseUnit, abilityIds: string[] | undefined): number {
  if (!abilityIds?.length) return 1
  const activeAbility = [...abilityIds].reverse().find((ability) => unit.abilities.includes(ability))
  return activeAbility ? getAbilityMultipliers()[activeAbility]?.fatigue ?? 1 : 1
}

function getAccumulationMultiplier(
  unit: BaseUnit,
  abilityIds?: string[],
  formation?: FormationType,
): number {
  const unitMultiplier = getUnitNumberParam(unit.type, 'fatigueAccumMult') ?? 1
  const formationMultiplier = getFormationMultipliers()[formation ?? unit.getEffectiveFormation()]?.fatigue ?? 1
  const abilityMultiplier = getAbilityFatigueMultiplier(unit, abilityIds)
  return Math.max(0, unitMultiplier)
    * Math.max(0, formationMultiplier)
    * Math.max(0, abilityMultiplier)
    * multiplyEnvironmentParam(unit, 'fatigueAccumMult')
}

function getRecoveryMultiplier(unit: BaseUnit): number {
  const unitMultiplier = getUnitNumberParam(unit.type, 'fatigueRecoveryMult') ?? 1
  const environmentMultiplier = multiplyEnvironmentParam(unit, 'fatigueRecoveryMult')
  const formationBonus = getFormationFatigueRecoveryMult(unit.getEffectiveFormation()) ?? 1
  // Nobody rests while the camp is being set up or broken.
  const formationMultiplier = formationBonus !== 1 && getOngoingFormationChange(unit) ? 1 : formationBonus
  // Two bonuses do not stack, the better one counts: a camp set up in a house
  // rests no faster than a camp in a field.
  const restMultiplier = environmentMultiplier > 1 && formationMultiplier > 1
    ? Math.max(environmentMultiplier, formationMultiplier)
    : environmentMultiplier * formationMultiplier
  return Math.max(0, unitMultiplier) * restMultiplier
}

/**
 * How much tiredness a stretch of time spent this way costs, or gives back
 * when it is negative. Separate from applying it, so that the same arithmetic
 * can answer what a unit's state *will* be without making it so.
 */
export function fatigueDelta(unit: BaseUnit, dtSeconds: number, step: FatigueStep): number {
  const config = getFatigueConfig()
  const hours = Math.max(0, dtSeconds) / 3600
  if (hours <= 0) return 0

  let delta = 0
  if (step.isAttacking) {
    delta += hours / config.attackHoursPerPoint
      * getAccumulationMultiplier(unit, step.attackAbilityIds, step.formation)
  }
  if (step.didMove) {
    delta += hours / config.moveHoursPerPoint
      * getAccumulationMultiplier(unit, step.moveAbilityIds, step.formation)
  }

  if (!step.didMove && !step.isAttacking && !unit.isRetreat) {
    const attackedMultiplier = unit.hasPendingAttackDamage()
      ? config.attackedRecoveryMultiplier
      : 1
    delta -= hours * config.recoveryPerHour * attackedMultiplier * getRecoveryMultiplier(unit)
  }

  return delta
}

function commandAbilityIds(command: { getState(): { state: unknown } } | null | undefined): string[] {
  const abilities = (command?.getState().state as { abilities?: unknown } | undefined)?.abilities
  return Array.isArray(abilities) ? abilities.map(String) : []
}

/**
 * Points of tiredness a unit gains and loses per game minute at what its queue
 * has it doing now. One of the two is always zero.
 */
export function getFatigueRatesPerMinute(unit: BaseUnit): { gain: number; recovery: number } {
  const commands = unit.getCommands()
  const move = getCurrentMove(unit, commands)
  const attack = commands.find((command) => (
    command.type === UnitCommandTypes.Attack && !command.isFinished(unit)
  ))
  const delta = fatigueDelta(unit, 60, {
    didMove: Boolean(move),
    isAttacking: Boolean(attack),
    moveAbilityIds: commandAbilityIds(move),
    attackAbilityIds: commandAbilityIds(attack),
  })
  return { gain: Math.max(0, delta), recovery: Math.max(0, -delta) }
}

/** What tiredness does to what a unit hits for. */
export function fatigueDamageMultiplier(fatigue: number): number {
  const config = getFatigueConfig()
  const level = clamp(fatigue, 0, config.max)
  return Math.max(
    config.minDamageMultiplier,
    1 - Math.pow(level / config.max, config.damageCurvePower),
  )
}

/** What tiredness does to how fast it gets anywhere. */
export function fatigueSpeedMultiplier(fatigue: number): number {
  const config = getFatigueConfig()
  const level = clamp(fatigue, 0, config.max)
  return config.speedThresholds.find((entry) => level > entry.moreThan)?.multiplier ?? 1
}

export function updateUnitFatigue(unit: BaseUnit, dtSeconds: number, step: FatigueStep): void {
  const config = getFatigueConfig()
  const delta = fatigueDelta(unit, dtSeconds, step)
  if (delta === 0) return

  const next = clamp(unit.fatigue + delta, 0, config.max)
  if (next !== unit.fatigue) {
    unit.fatigue = next
    unit.setDirty()
  }
}
