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
  /** The formation the unit was in when the change began; absent until then. */
  from?: FormationType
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

  start(unit: BaseUnit) {
    super.start(unit)
    this.begin(unit)
  }

  /**
   * A formation that takes time to set up, such as a camp, is on the unit from
   * the first minute, with its drawbacks; its rest bonus waits for the end of
   * the change. Leaving works the other way: it stays until the time is up.
   */
  begin(unit: BaseUnit) {
    if (this.state.from != null) return
    this.state.from = unit.getFormation()
    if (getFormationChangeMinutes(this.state.newFormation) != null) {
      unit.setFormation(this.state.newFormation)
    }
  }

  /** Whether the unit is in the middle of setting up or breaking such a formation. */
  isLongChangeBegun(): boolean {
    const { from, newFormation } = this.state
    return from != null && from !== newFormation
      && (getFormationChangeMinutes(from) ?? getFormationChangeMinutes(newFormation)) != null
  }

  update(unit: BaseUnit, dt: number) {
    this.state.elapsed += dt
    if (this.isFinished(unit)) {
      unit.setFormation(this.state.newFormation)
    }
  }

  isFinished(unit: BaseUnit): boolean {
    return this.state.elapsed >= changeSeconds(this.state.from ?? unit.getFormation(), this.state.newFormation)
  }

  /** `from` is the formation the unit will be in when the command's turn comes. */
  estimate(unit: BaseUnit, from: FormationType = unit.getFormation()): number {
    return Math.max(0, changeSeconds(this.state.from ?? from, this.state.newFormation) - this.state.elapsed)
  }

  getState() {
    return {
      type: this.type,
      status: this.status,
      state: this.state,
    }
  }
}
