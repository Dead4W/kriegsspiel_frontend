import type { vec2 } from "@/engine/types.ts";
import { add, rotateVec2 } from "@/engine/math.ts";

export type FormationSeedItem = {
  unitId: string;
  startPos: vec2;
};

export function buildFormationCenter(units: FormationSeedItem[]): vec2 | null {
  if (!units.length) return null;
  const sum = units.reduce(
    (acc, unit) => ({
      x: acc.x + unit.startPos.x,
      y: acc.y + unit.startPos.y,
    }),
    { x: 0, y: 0 }
  );
  return {
    x: sum.x / units.length,
    y: sum.y / units.length,
  };
}

export function buildFormationOffsets(
  units: FormationSeedItem[],
  center: vec2 | null
): Record<string, vec2> {
  if (!center) return {};
  return Object.fromEntries(
    units.map((unit) => [
      unit.unitId,
      {
        x: unit.startPos.x - center.x,
        y: unit.startPos.y - center.y,
      },
    ])
  );
}

/** Where a unit stands when the formation is centred on `target` and turned by `rotation`. */
export function getFormationTargetPoint(target: vec2, unitOffset: vec2, rotation = 0): vec2 {
  return add(target, rotateVec2(unitOffset, rotation));
}
