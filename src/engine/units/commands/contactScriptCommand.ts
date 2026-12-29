import { BaseCommand } from "./baseCommand.ts";
import type { BaseUnit } from "@/engine/units/baseUnit.ts";
import { UnitCommandTypes } from "@/engine/units/enums/UnitCommandTypes.ts";
import {
  readContactScriptOrder,
  startContactScript,
  type ContactScriptOrder,
} from "@/engine/units/contactScripts/types.ts";

/** `script: null` takes away whatever script the unit had. */
export type ContactScriptCommandState =
  (Partial<ContactScriptOrder> & { script: ContactScriptOrder["script"] | null }) & { given?: boolean };

/**
 * Tells a scripted unit how to act when it meets the enemy. Takes no time, and
 * takes effect where it stands in the queue: after a move, on arrival.
 */
export class ContactScriptCommand extends BaseCommand<
  UnitCommandTypes.ContactScript,
  ContactScriptCommandState
> {
  readonly type: UnitCommandTypes.ContactScript = UnitCommandTypes.ContactScript;

  constructor(private state: ContactScriptCommandState) {
    super();
  }

  update(unit: BaseUnit) {
    this.state.given = true;
    if (!unit.scripted) return;
    // Whatever the last script had switched off is switched on again first.
    const before = unit.contactScript?.autoAttackBefore;
    if (before != null) unit.setAutoAttack(before);

    const order = readContactScriptOrder(this.state);
    const script = order ? startContactScript(order) : null;
    // Sent with a march into a contact already going on, the march is what the
    // general wants done about it.
    if (script && this.isMarchingInContact(unit)) script.phase = "overruled";
    unit.contactScript = script;
    unit.setDirty();
  }

  private isMarchingInContact(unit: BaseUnit): boolean {
    return unit.getCommands().some((command) => (
      command.type === UnitCommandTypes.Move && !command.isFinished(unit)
    )) && window.ROOM_WORLD.units.getDirectView(unit).some((other) => (
      other.team !== unit.team && other.alive && !other.isRetreat
    ));
  }

  isFinished(): boolean {
    return this.state.given === true;
  }

  estimate(): number {
    return 0;
  }

  getState() {
    return { type: this.type, status: this.status, state: this.state };
  }
}
