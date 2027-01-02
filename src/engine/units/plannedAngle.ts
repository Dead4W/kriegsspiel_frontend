import type { vec2 } from '@/engine/types.ts'
import { normalizeAngle } from '@/engine/math.ts'
import type { BaseUnit } from '@/engine/units/baseUnit.ts'
import type { MoveCommandState } from '@/engine/units/commands/moveCommand.ts'
import { UnitCommandTypes } from '@/engine/units/enums/UnitCommandTypes.ts'

/** Unit textures are "forward = top", so the angle is shifted from the +X one. */
export function getTravelAngle(from: vec2, to: vec2): number | null {
  const dx = to.x - from.x
  const dy = to.y - from.y
  if (dx === 0 && dy === 0) return null
  return normalizeAngle(Math.atan2(dy, dx) + Math.PI / 2)
}

/** The angle the unit ends up with once its queued moves are done. */
export function getPlannedAngle(unit: BaseUnit): number {
  let from = unit.pos
  let angle = unit.angle
  for (const command of unit.getCommands()) {
    if (command.type !== UnitCommandTypes.Move) continue
    const { target, facing } = command.getState().state as MoveCommandState
    angle = facing ?? getTravelAngle(from, target) ?? angle
    from = target
  }
  return angle
}
