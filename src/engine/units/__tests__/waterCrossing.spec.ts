// The engine barrel has to be initialized first: baseUnit and the engine index
// import each other, and the app happens to load the index first.
import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import { world } from "@/engine/world/world";
import type { BaseUnit } from "@/engine/units/baseUnit";
import type { unitstate } from "@/engine/units/types";
import { MoveCommand } from "@/engine/units/commands/moveCommand";
import { processUnitCommands } from "@/engine/world/runTurnStep";
import { buildRoadTurnRoutePoints } from "@/engine/world/roadPath";
import { findWaterCrossing } from "@/engine/world/waterCrossing";
import defaultResourcePack from "../../../../public/assets/default_resourcepack.json";

const SIZE = 400;
const RIVER = 1;
const BRIDGE = 2;

let instance: world;

function paint(rects: Array<{ x: number; y: number; w: number; h: number; id: number }>) {
  const pixels = new Uint8Array(SIZE * SIZE);
  for (const rect of rects) {
    for (let y = rect.y; y < rect.y + rect.h; y += 1) {
      for (let x = rect.x; x < rect.x + rect.w; x += 1) pixels[y * SIZE + x] = rect.id;
    }
  }
  instance.setObjectNavMeshDecoded(SIZE, SIZE, ["", "river", "bridge"], pixels);
}

function march(from: { x: number; y: number }, to: { x: number; y: number }): BaseUnit {
  const unit = instance.units.upsert({
    id: "unit-1",
    type: "infantry",
    team: Team.RED,
    pos: from,
  } as unitstate);
  unit.setCommands([new MoveCommand({
    target: to,
    modifier: null,
    abilities: [],
    orderIndex: 0,
    uniqueId: "order-1",
    isPatrol: false,
  })]);
  for (let step = 0; step < 60 && unit.getCommands().length; step += 1) {
    processUnitCommands(instance, 60);
  }
  expect(Math.hypot(unit.pos.x - to.x, unit.pos.y - to.y)).toBeLessThanOrEqual(1);
  return unit;
}

beforeEach(() => {
  window.ROOM_PARAMS = {};
  window.CLIENT_SETTINGS = {} as unknown as typeof window.CLIENT_SETTINGS;
  window.ROOM_SETTINGS = {} as unknown as typeof window.ROOM_SETTINGS;
  window.PLAYER = { name: "admin", team: Team.ADMIN };
  window.RESOURCEPACK = defaultResourcePack as unknown as typeof window.RESOURCEPACK;
  instance = new world({ imageUrl: "", heightMapUrl: "", width: SIZE, height: SIZE, metersPerPixel: 5 });
  instance.stage = RoomGameStage.WAR;
  window.ROOM_WORLD = instance as unknown as typeof window.ROOM_WORLD;
});

describe("water crossing", () => {
  it("costs nothing to leave from and march along the bank", () => {
    paint([{ x: 200, y: 0, w: 6, h: SIZE, id: RIVER }]);
    const unit = march({ x: 196, y: 50 }, { x: 196, y: 150 });
    expect(unit.hasInWater).toBe(false);
    expect(unit.hp).toBe(unit.stats.maxHp);
  });

  it("halves a unit once for a river narrower than a step", () => {
    paint([{ x: 200, y: 0, w: 2, h: SIZE, id: RIVER }]);
    const unit = march({ x: 180, y: 100 }, { x: 220, y: 100 });
    expect(unit.hasInWater).toBe(true);
    expect(unit.hp).toBe(unit.stats.maxHp / 2);
  });

  it("costs nothing over a bridge", () => {
    paint([
      { x: 200, y: 0, w: 6, h: SIZE, id: RIVER },
      { x: 196, y: 98, w: 14, h: 5, id: BRIDGE },
    ]);
    const unit = march({ x: 180, y: 100 }, { x: 220, y: 100 });
    expect(unit.hasInWater).toBe(false);
  });

  it("builds a route around a river bend without cutting it", () => {
    // A river running down with a spur sticking out of it across the direct way.
    paint([
      { x: 200, y: 0, w: 6, h: SIZE, id: RIVER },
      { x: 180, y: 150, w: 20, h: 3, id: RIVER },
    ]);
    const from = { x: 196, y: 100 };
    const route = buildRoadTurnRoutePoints(instance, from, { x: 196, y: 200 });
    expect(route[route.length - 1]).toEqual({ x: 196, y: 200 });
    let cursor = from;
    for (const point of route) {
      expect(findWaterCrossing(instance, cursor, point)).toBeNull();
      cursor = point;
    }
  });
});
