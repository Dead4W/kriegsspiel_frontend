import type { vec2 } from '@/engine/types.ts'
import type { BaseUnit } from '@/engine/units/baseUnit.ts'
import type { AttackCommandState } from '@/engine/units/commands/attackCommand.ts'
import { clamp } from '@/engine/math.ts'
import { getUnitDistanceModifier } from '@/engine/units/modifiers/UnitDistanceModifier.ts'
import { ROOM_SETTING_KEYS } from '@/enums/roomSettingsKeys.ts'

/** Damage per minute that already looks like the heaviest possible fire. */
const MAX_INTENSITY_DAMAGE = 16
/** Raises small values so ordinary infantry fire stays noticeable next to a gatling. */
const INTENSITY_CURVE = 4
/** Players see enemy fire only in coarse steps, so it does not give away the exact strength. */
const OBSERVED_INTENSITY_LEVELS = 4

/**
 * Rough damage per minute of an attack aimed at `point`, for visuals only.
 * Per-target modifiers (height, cover, line of sight) are left out on purpose:
 * this runs for every attack on every frame.
 */
export function estimateAttackDamage(
  unit: BaseUnit,
  state: Pick<AttackCommandState, 'damageModifier'>,
  point: vec2,
  targetsCount = 1,
): number {
  if (!unit.alive || unit.isRetreat) return 0
  if (window.ROOM_SETTINGS[ROOM_SETTING_KEYS.LIMITED_AMMO] && unit.ammo <= 0) return 0

  const distance =
    Math.hypot(point.x - unit.pos.x, point.y - unit.pos.y) * window.ROOM_WORLD.map.metersPerPixel
  const hpRatio = unit.stats.maxHp > 0 ? unit.hp / unit.stats.maxHp : 0
  const damage =
    (unit.damage * hpRatio * (state.damageModifier ?? 1) * getUnitDistanceModifier(unit.type, distance)) /
    Math.max(1, targetsCount)

  return Number.isFinite(damage) ? Math.max(0, damage) : 0
}

/** Maps damage per minute to 0..1 on a logarithmic scale. */
export function damageToIntensity(damage: number): number {
  if (!(damage > 0)) return 0
  return clamp(
    Math.log1p(damage * INTENSITY_CURVE) / Math.log1p(MAX_INTENSITY_DAMAGE * INTENSITY_CURVE),
    0,
    1,
  )
}

/** Intensity as an opposing observer perceives it. */
export function damageToObservedIntensity(damage: number): number {
  return Math.ceil(damageToIntensity(damage) * OBSERVED_INTENSITY_LEVELS) / OBSERVED_INTENSITY_LEVELS
}
