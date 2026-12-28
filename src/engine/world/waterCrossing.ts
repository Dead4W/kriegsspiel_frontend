import type { vec2 } from "@/engine/types.ts";
import type { world } from "@/engine/world/world.ts";

/** How close an object has to be for a unit to count as being at it. */
export const NEAR_OBJECT_DISTANCE_METERS = 50;

export const WATER_ENTITIES = ["water", "river"];
/** Ground that carries a unit over water: next to it nobody gets wet. */
const DRY_CROSSING_ENTITIES = ["good_road", "bridge", "road", "railway"];

type CrossingWorld = Pick<world, "getObjectNavMeshEntityAt" | "findNearestObjectPoint"> & {
  map: { metersPerPixel: number };
};

function isWaterAt(w: CrossingWorld, pos: vec2): boolean {
  const entity = w.getObjectNavMeshEntityAt(pos);
  return entity != null && WATER_ENTITIES.includes(entity);
}

/**
 * The first point where walking straight from `from` to `to` puts a unit into
 * water, or null when the way is dry. The whole segment is read, because one
 * step of a turn is longer than most rivers are wide.
 */
export function findWaterCrossing(w: CrossingWorld, from: vec2, to: vec2): vec2 | null {
  const metersPerPixel = Number(w.map.metersPerPixel) || 1;
  const dryRadiusPx = Math.max(1, Math.round(NEAR_OBJECT_DISTANCE_METERS / metersPerPixel));
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const samples = Math.max(1, Math.ceil(Math.hypot(dx, dy)));

  for (let i = 0; i <= samples; i += 1) {
    const point = { x: from.x + (dx * i) / samples, y: from.y + (dy * i) / samples };
    if (!isWaterAt(w, point)) continue;
    if (w.findNearestObjectPoint(point, DRY_CROSSING_ENTITIES, dryRadiusPx)) continue;
    return point;
  }
  return null;
}
