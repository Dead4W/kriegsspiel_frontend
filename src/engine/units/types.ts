import type {vec2} from "@/engine/types.ts";
import type {UnitCommandTypes} from "@/engine/units/enums/UnitCommandTypes.ts";
import type {AttackCommandState} from "@/engine/units/commands/attackCommand.ts";
import type {ChangeFormationCommandState} from "@/engine/units/commands/changeFormationCommand.ts";
import type {MoveCommandState} from "@/engine/units/commands/moveCommand.ts";
import type {WaitCommandState} from "@/engine/units/commands/waitCommand.ts";
import type {DeliveryCommandState} from "@/engine/units/commands/deliveryCommand.ts";
import type {FollowCommandState} from "@/engine/units/commands/followCommand.ts";
import type {RetreatCommandState} from "@/engine/units/commands/retreatCommand.ts";
import type {ContactScriptCommandState} from "@/engine/units/commands/contactScriptCommand.ts";
import type {ContactScriptState} from "@/engine/units/contactScripts/types.ts";
import {CommandStatus} from "@/engine/units/commands/baseCommand.ts";
import type {MessageLinked} from "@/engine/units/baseUnit.ts";
import type {UnitHpHistorySample} from "@/engine/units/hpHistory.ts";
import type {UnitAbilityType} from "@/engine/units/modifiers/UnitAbilityModifiers.ts";
import type { UnitTriggerState } from "@/engine/units/triggers/types.ts";

export type { UnitTriggerState, UnitAiTriggerState } from "@/engine/units/triggers/types.ts";
export { UnitTriggerTypes } from "@/engine/units/triggers/UnitTriggerTypes.ts";
export type { UnitTriggerType } from "@/engine/units/triggers/UnitTriggerTypes.ts";

export type uuid = string

export type unitTeam = 'red' | 'blue' | 'neutral'

export const unitType = {
  GENERAL: 'general',
  MESSENGER: 'messenger',
} as const

export type unitType = string

// Formation ids are defined by the loaded resourcepack.
export type FormationType = string


export interface unitstate {
  id: uuid
  type: unitType
  team: unitTeam
  pos: vec2
  hasInWater?: boolean
  fatigue?: number
  autoAttack?: boolean
  periodicBatch?: boolean
  angle?: number
  isRetreatState?: boolean
  /** Incoming fire keeps the unit from shooting. Set by the side that runs the turn. */
  isSuppressed?: boolean
  roomMapUserId?: number
  seenRoomUserIds?: number[]

  label?: string

  hp?: number
  hpHistory?: UnitHpHistorySample[]
  hpLost5min?: number
  ammo?: number

  morale?: number

  commands?: commandstate[]

  envState?: string[]
  manualEnvironment?: string | null

  formation?: FormationType;
  activeAbilityType?: UnitAbilityType | null;
  triggers?: UnitTriggerState[];
  aiTriggers?: UnitTriggerState[];

  messagesLinked?: MessageLinked[],

  directView?: boolean
  isDirectChain?: boolean
  /**
   * A marker for the other side, placed by a player to read vision. Not part
   * of the real force.
   */
  hypothetical?: boolean
  /**
   * Acts on a contact script when it meets the enemy out of its general's
   * reach. Decided when the unit is raised and never afterwards.
   */
  scripted?: boolean
  contactScript?: ContactScriptState | null
}

export type commandstate =
  { type: UnitCommandTypes.Move; status: CommandStatus; state: MoveCommandState }
  | { type: UnitCommandTypes.Attack; status: CommandStatus; state: AttackCommandState }
  | { type: UnitCommandTypes.ChangeFormation; status: CommandStatus; state: ChangeFormationCommandState }
  | { type: UnitCommandTypes.Wait; status: CommandStatus; state: WaitCommandState }
  | { type: UnitCommandTypes.Delivery; status: CommandStatus; state: DeliveryCommandState }
  | { type: UnitCommandTypes.Follow; status: CommandStatus; state: FollowCommandState }
  | { type: UnitCommandTypes.Retreat; status: CommandStatus; state: RetreatCommandState }
  | { type: UnitCommandTypes.ContactScript; status: CommandStatus; state: ContactScriptCommandState }
