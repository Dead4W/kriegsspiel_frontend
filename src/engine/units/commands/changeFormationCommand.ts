// units/commands/changeFormationCommand.ts
import { BaseCommand } from "./baseCommand.ts";
import type { BaseUnit } from "@/engine/units/baseUnit.ts";
import type { FormationType } from "@/engine";
import {UnitCommandTypes} from "@/engine/units/enums/UnitCommandTypes.ts";
import { getFormationChangeMinutes } from "@/engine/resourcePack/formations.ts";

const DEFAULT_CHANGE_MINUTES = 1

function changeSeconds(from: FormationType, to: FormationType): number {
  if (from === to) return DEFAULT_CHANGE_MINUTES * 60
  return Math.max(
    getFormationChangeMinutes(from) ?? DEFAULT_CHANGE_MINUTES,
    getFormationChangeMinutes(to) ?? DEFAULT_CHANGE_MINUTES,
  ) * 60
}

export interface ChangeFormationCommandState {
  newFormation: FormationType
  elapsed: number
}

export class ChangeFormationCommand extends BaseCommand<
  UnitCommandTypes.ChangeFormation,
  ChangeFormationCommandState
> {
  readonly type: UnitCommandTypes.ChangeFormation =
    UnitCommandTypes.ChangeFormation

  constructor(private state: ChangeFormationCommandState) {
    super()
  }

  update(unit: BaseUnit, dt: number) {
    this.state.elapsed += dt
    if (this.isFinished(unit)) {
      unit.setFormation(this.state.newFormation)
    }
  }

  isFinished(unit: BaseUnit): boolean {
    return this.state.elapsed >= changeSeconds(unit.getFormation(), this.state.newFormation)
  }

  /** `from` is the formation the unit will be in when the command's turn comes. */
  estimate(unit: BaseUnit, from: FormationType = unit.getFormation()): number {
    return Math.max(0, changeSeconds(from, this.state.newFormation) - this.state.elapsed)
  }

  getState() {
    return {
      type: this.type,
      status: this.status,
      state: this.state,
    }
  }
}
