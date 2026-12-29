import { unitType, type commandstate } from '@/engine/units/types.ts'
import { UnitCommandTypes } from '@/engine/units/enums/UnitCommandTypes.ts'
import { createUnitCommand } from '@/engine/units/commands'
import { keepOngoingFormationChange } from '@/engine/units/formationChange.ts'
import type { BaseUnit } from '@/engine/units/baseUnit.ts'
import { overruleContactScript, type ContactScriptState } from '@/engine/units/contactScripts/types.ts'
import type { BaseCommand } from '@/engine/units/commands/baseCommand.ts'

const DIRECT_VIEW_COMMAND_TYPES = new Set<string>(Object.values(UnitCommandTypes))

export type DirectViewSendOrderUnit = {
  alive?: boolean
  isRetreat?: boolean
  type?: string
  manualEnvironment: unknown
  contactScript?: ContactScriptState | null
  getCommands?: BaseUnit['getCommands']
  setCommands: (commands: BaseCommand<UnitCommandTypes, unknown>[]) => void
}

function isKnownDirectViewCommand(command: unknown): command is commandstate {
  if (!command || typeof command !== 'object') return false
  const type = (command as { type?: unknown }).type
  return typeof type === 'string' && DIRECT_VIEW_COMMAND_TYPES.has(type)
}

/**
 * A surrendered unit does not take a direct-view order. Otherwise the current
 * queue is replaced, including wait; an empty payload means stop. A camp being
 * set up or broken is the exception: the order waits for it.
 */
export function applyDirectViewSendOrder(
  unit: DirectViewSendOrderUnit,
  incomingCommands: unknown[],
): boolean {
  if (unit.alive === false || unit.isRetreat) return false
  if (unit.type === unitType.MESSENGER) return false

  const commands = (Array.isArray(incomingCommands) ? incomingCommands : [])
    .filter(isKnownDirectViewCommand)
    .map((command) => createUnitCommand(command))

  unit.manualEnvironment = null
  unit.setCommands(unit.getCommands
    ? keepOngoingFormationChange(unit as BaseUnit, commands)
    : commands)
  overruleContactScript(unit)
  return true
}
