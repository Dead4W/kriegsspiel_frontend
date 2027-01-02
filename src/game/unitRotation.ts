import type { vec2 } from '@/engine/types'
import type { BaseUnit } from '@/engine/units/baseUnit'
import { add, centerOf, normalizeAngle, rotateVec2, sub } from '@/engine/math'
import { canPlayerMutateUnit, wouldPlanningMoveOverlap } from '@/game/planningSpawns'

/**
 * Turns units on the spot as one block, without an order. Nothing is turned if
 * any of them cannot take its new place: the formation never breaks.
 */
export function rotateUnitsInPlace(units: BaseUnit[], delta: number): boolean {
  const moving = units.filter((unit) => canPlayerMutateUnit(unit))
  if (!moving.length) return false

  if (moving.length > 1) {
    const origins = new Map<string, vec2>(moving.map((unit) => [unit.id, { ...unit.pos }]))
    const center = centerOf([...origins.values()])
    const destinationOf = ({ id }: { id: string }) =>
      add(center, rotateVec2(sub(origins.get(id)!, center), delta))
    if (wouldPlanningMoveOverlap(moving, destinationOf)) return false

    for (const unit of moving) unit.move(destinationOf(unit))
    const isBlocked = moving.some((unit) => {
      const destination = destinationOf(unit)
      return Math.hypot(unit.pos.x - destination.x, unit.pos.y - destination.y) > 0.01
    })
    if (isBlocked) {
      for (const unit of moving) {
        unit.pos = origins.get(unit.id)!
        unit.setDirty()
      }
      return false
    }
  }

  for (const unit of moving) {
    unit.angle = normalizeAngle(unit.angle + delta)
    unit.setDirty()
  }
  return true
}
