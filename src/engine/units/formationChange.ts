import type { BaseUnit } from '@/engine/units/baseUnit.ts'
import type { FormationType } from '@/engine/units/types.ts'
import {
  ChangeFormationCommand,
  type ChangeFormationCommandState,
} from '@/engine/units/commands/changeFormationCommand.ts'
import { UnitCommandTypes } from '@/engine/units/enums/UnitCommandTypes.ts'
import { hasFormationTag } from '@/engine/resourcePack/formations.ts'
import { getUnitTypeDef } from '@/engine/resourcePack/units.ts'

type UnitCommands = ReturnType<BaseUnit['getCommands']>

/** Commands that run alongside the rest of the queue instead of taking a turn in it. */
const PARALLEL_COMMAND_TYPES: readonly UnitCommandTypes[] = [
  UnitCommandTypes.Attack,
  UnitCommandTypes.Retreat,
  UnitCommandTypes.Delivery,
  UnitCommandTypes.Follow,
]

function newFormationOf(command: UnitCommands[number]): FormationType {
  return (command.getState().state as ChangeFormationCommandState).newFormation
}

function isLongChangeBegun(command: UnitCommands[number]): boolean {
  return command instanceof ChangeFormationCommand && command.isLongChangeBegun()
}

/** The camp, or the like, the unit is setting up or breaking right now. */
export function getOngoingFormationChange(unit: BaseUnit): ChangeFormationCommand | null {
  return (unit.getCommands().find((command) => (
    isLongChangeBegun(command) && !command.isFinished(unit)
  )) as ChangeFormationCommand | undefined) ?? null
}

/**
 * New orders for a unit, behind the change it is in the middle of. Without it
 * replacing the queue would finish setting up a camp at once.
 */
export function keepOngoingFormationChange<T>(
  unit: BaseUnit,
  commands: T[],
): Array<T | ChangeFormationCommand> {
  const ongoing = getOngoingFormationChange(unit)
  const next = commands.filter((command) => !isLongChangeBegun(command as UnitCommands[number]))
  return ongoing ? [ongoing, ...next] : next
}

/** Called off by the umpire: a camp that is not set up yet is gone again. */
export function cancelFormationChange(unit: BaseUnit): void {
  const from = getOngoingFormationChange(unit)?.getState().state.from
  if (from != null) unit.setFormation(from)
}

/** The formation a unit takes up to march out of one it cannot move in. */
function getMarchFormation(unit: BaseUnit): FormationType {
  const formation = getUnitTypeDef(unit.type)?.defaultFormation ?? 'default'
  return hasFormationTag(formation, 'cant_move') ? 'default' : formation
}

/** The command whose turn it is, leaving aside those that run alongside. */
function getCurrentCommand(unit: BaseUnit, commands: UnitCommands) {
  return commands.find((command) => (
    !PARALLEL_COMMAND_TYPES.includes(command.type) && !command.isFinished(unit)
  ))
}

/** Whether the unit is busy changing formation, so its moves wait their turn. */
export function isChangingFormation(unit: BaseUnit, commands: UnitCommands): boolean {
  return getCurrentCommand(unit, commands)?.type === UnitCommandTypes.ChangeFormation
}

/** The move the unit is walking now, if nothing in its queue or formation holds it. */
export function getCurrentMove(unit: BaseUnit, commands: UnitCommands) {
  const current = getCurrentCommand(unit, commands)
  if (current?.type !== UnitCommandTypes.Move) return null
  return hasFormationTag(unit.getFormation(), 'cant_move') && !unit.isRetreat ? null : current
}

/** The formation the unit will be in once its queue is done. */
export function getQueuedFormation(unit: BaseUnit): FormationType {
  const changes = unit.getCommands().filter((command) => (
    command.type === UnitCommandTypes.ChangeFormation
  ))
  const last = changes[changes.length - 1]
  return last ? newFormationOf(last) : unit.getFormation()
}

/**
 * Puts a formation change before every move the unit would otherwise start from
 * a formation it cannot move in. A routed unit does not wait: it runs at once.
 */
export function queueFormationExitBeforeMoves(unit: BaseUnit): void {
  const commands = unit.getCommands()

  if (unit.isRetreat) {
    const kept = commands.filter((command) => (
      command.type !== UnitCommandTypes.ChangeFormation
      || !(isLongChangeBegun(command) || hasFormationTag(newFormationOf(command), 'cant_move'))
    ))
    if (kept.length !== commands.length) unit.setCommands(kept)
    if (hasFormationTag(unit.getFormation(), 'cant_move')) {
      unit.setFormation(getMarchFormation(unit))
    }
    return
  }

  let formation = unit.getFormation()
  const next: UnitCommands = []
  for (const command of commands) {
    if (command.type === UnitCommandTypes.ChangeFormation) {
      formation = newFormationOf(command)
    } else if (
      command.type === UnitCommandTypes.Move
      && !command.isFinished(unit)
      && hasFormationTag(formation, 'cant_move')
    ) {
      formation = getMarchFormation(unit)
      next.push(new ChangeFormationCommand({ newFormation: formation, elapsed: 0 }))
    }
    next.push(command)
  }
  if (next.length !== commands.length) unit.setCommands(next)
}
