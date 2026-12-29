import type { BaseUnit } from "@/engine/units/baseUnit.ts";
import type { world } from "@/engine/world/world.ts";
import type { ChatMessageObservation } from "@/engine/types/chatMessage.ts";
import { unitType } from "@/engine/units/types.ts";
import { emitUnitLinkedMessage } from "@/engine/units/messageOrders.ts";
import { translate } from "@/i18n";

/** Nearer than this share of its sight a unit can judge a strength as well. */
const STRENGTH_SIGHT_SHARE = 0.5;

function metersBetween(worldInstance: world, a: BaseUnit, b: BaseUnit): number {
  return Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) * worldInstance.map.metersPerPixel;
}

export function observe(
  worldInstance: world,
  unit: BaseUnit,
  enemies: readonly BaseUnit[],
): ChatMessageObservation {
  return {
    at: worldInstance.time,
    reporters: [{
      unitId: unit.id,
      type: unit.type,
      pos: { x: unit.pos.x, y: unit.pos.y },
      hp: unit.hp,
      maxHp: unit.stats.maxHp,
      fatigue: unit.fatigue,
      morale: unit.morale,
      formation: unit.getFormation(),
      envState: [...unit.envState],
      isRetreat: unit.isRetreat,
    }],
    seen: enemies.map((enemy) => {
      const distanceMeters = Math.round(metersBetween(worldInstance, unit, enemy));
      return {
        unitId: enemy.id,
        team: enemy.team,
        type: enemy.type,
        pos: { x: enemy.pos.x, y: enemy.pos.y },
        ...(distanceMeters <= unit.visionRange * STRENGTH_SIGHT_SHARE
          ? { hp: enemy.hp, maxHp: enemy.stats.maxHp }
          : {}),
        formation: enemy.getFormation(),
        seenBy: [{ unitId: unit.id, distanceMeters }],
      };
    }),
  };
}

/** Sends a rider to the general with what the unit can see. */
export function reportContact(
  worldInstance: world,
  unit: BaseUnit,
  enemies: readonly BaseUnit[],
): boolean {
  const hasGeneral = worldInstance.units.list().some((other) => (
    other.type === unitType.GENERAL && other.team === unit.team && other.alive
  ));
  if (!hasGeneral || !enemies.length) return false;

  const counts = new Map<string, number>();
  for (const { type } of enemies) counts.set(type, (counts.get(type) ?? 0) + 1);
  const seen = [...counts].map(([type, count]) => `${translate(`unit.${type}`)} × ${count}`).join(", ");
  return emitUnitLinkedMessage(
    null,
    unit,
    translate("contact_script.report", { unit: unit.label, seen }),
    null,
    observe(worldInstance, unit, enemies),
  );
}
