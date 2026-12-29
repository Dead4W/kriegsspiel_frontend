import { BaseCommand } from "@/engine/units/commands/baseCommand.ts";
import {AttackCommand, type AttackCommandState} from "@/engine/units/commands/attackCommand.ts";
import {
  ChangeFormationCommand,
  type ChangeFormationCommandState
} from "@/engine/units/commands/changeFormationCommand.ts";
import {MoveCommand, type MoveCommandState} from "@/engine/units/commands/moveCommand.ts";
import {UnitCommandTypes} from "@/engine/units/enums/UnitCommandTypes.ts";
import type {commandstate} from "@/engine";
import {WaitCommand, type WaitCommandState} from "@/engine/units/commands/waitCommand.ts";
import {
  DeliveryCommand,
  type DeliveryCommandState
} from "@/engine/units/commands/deliveryCommand.ts";
import {
  FollowCommand,
  type FollowCommandState
} from "@/engine/units/commands/followCommand.ts";
import {
  RetreatCommand,
  type RetreatCommandState
} from "@/engine/units/commands/retreatCommand.ts";

import {
  ContactScriptCommand,
  type ContactScriptCommandState
} from "@/engine/units/commands/contactScriptCommand.ts";

export function initUnitCommand(state: commandstate) {
  switch (state.type) {
    case UnitCommandTypes.Attack:
      return new AttackCommand(state.state)
    case UnitCommandTypes.Move:
      return new MoveCommand(state.state)
    case UnitCommandTypes.ChangeFormation:
      return new ChangeFormationCommand(state.state)
    case UnitCommandTypes.Delivery:
      return new DeliveryCommand(state.state)
    case UnitCommandTypes.Follow:
      return new FollowCommand(state.state)
    case UnitCommandTypes.Wait:
      return new WaitCommand(state.state)
    case UnitCommandTypes.ContactScript:
      return new ContactScriptCommand(state.state);
    case UnitCommandTypes.Retreat:
      return new RetreatCommand(state.state)
    default:
      // @ts-ignore
      throw new Error(`Unknown unit type: "${state.type}"`)
  }
}

export function createUnitCommand(state: commandstate): BaseCommand<UnitCommandTypes, AttackCommandState | ChangeFormationCommandState | MoveCommandState | WaitCommandState | DeliveryCommandState | FollowCommandState | RetreatCommandState | ContactScriptCommandState> {
  const cmd = initUnitCommand(state)
  cmd.status = state.status
  return cmd;
}

