import type { FormationType } from "@/engine";
import type { BaseUnit } from "@/engine/units/baseUnit";
import type { commandstate } from "@/engine/units/types";
import { getFormationChangeMinutes } from "@/engine/resourcePack/formations";
import { getUnitFormationTypes } from "@/engine/resourcePack/units";
import { ChangeFormationCommand } from "@/engine/units/commands/changeFormationCommand";
import { UnitCommandTypes } from "@/engine/units/enums/UnitCommandTypes";
import { getQueuedFormation } from "@/engine/units/formationChange";
import { RoomGameStage } from "@/enums/roomStage";

interface ApplyChangeFormationOrderOptions {
  units: BaseUnit[];
  formation: FormationType;
}

/**
 * Ordinary formations are set at once. One that takes time to enter or leave,
 * such as a camp, goes into the unit's queue; before the war there is no clock
 * to wait for, so it is set at once as well.
 */
export function applyChangeFormationOrder(options: ApplyChangeFormationOrderOptions): void {
  const { units, formation } = options;
  const isWar = window.ROOM_WORLD.stage === RoomGameStage.WAR;

  for (const unit of units) {
    const from = getQueuedFormation(unit);
    const takesTime = [unit.getFormation(), from, formation]
      .some((type) => getFormationChangeMinutes(type) != null);
    if (!isWar || !takesTime) {
      unit.setFormation(formation);
      continue;
    }
    if (from === formation || !getUnitFormationTypes(unit.type).includes(formation)) continue;

    const command = new ChangeFormationCommand({ newFormation: formation, elapsed: 0 });
    const queue = unit.getCommands();
    const lastChange = queue.map(({ type }) => type).lastIndexOf(UnitCommandTypes.ChangeFormation);
    if (from === unit.getFormation() && getFormationChangeMinutes(from) != null) {
      // Leaving comes before any move already waiting, but after the camp is set up.
      queue.splice(lastChange + 1, 0, command);
      unit.setCommands(queue);
      continue;
    }
    // Nothing to wait for: the unit starts now, not on the next turn.
    if (!queue.some(({ type }) => type !== UnitCommandTypes.Attack)) command.begin(unit);
    unit.addCommand(command.getState() as commandstate);
  }
}
