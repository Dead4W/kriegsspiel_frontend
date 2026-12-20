// The engine barrel has to be initialized first: baseUnit and the engine index
// import each other, and the app happens to load the index first.
import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import { world } from "@/engine/world/world";
import { unitType, type unitstate } from "@/engine/units/types";
import {
  isPlanningPositionOccupiedByUnit,
  wouldPlanningMoveOverlap,
} from "@/game/planningSpawns";
import defaultResourcePack from "../../../public/assets/default_resourcepack.json";

/**
 * Planning uses the same overlap rule as the umpire tick: two units collide
 * when they stand at most COLLISION_RANGE_METERS apart.
 */

function place(
  x: number,
  type = "infantry",
  team: Team = Team.RED,
  hypothetical = false,
  y = 100,
): unitstate {
  return {
    id: `${type}-${team}-${x}-${y}${hypothetical ? "-h" : ""}`,
    type,
    team,
    pos: { x, y },
    hypothetical: hypothetical || undefined,
  } as unknown as unitstate;
}

let instance: world;

beforeEach(() => {
  window.ROOM_PARAMS = {};
  window.ROOM_SETTINGS = {} as unknown as typeof window.ROOM_SETTINGS;
  window.PLAYER = { name: "red", team: Team.RED };
  window.RESOURCEPACK = defaultResourcePack as unknown as typeof window.RESOURCEPACK;

  instance = new world({
    imageUrl: "",
    heightMapUrl: "",
    width: 1000,
    height: 1000,
    metersPerPixel: 1,
  });
  instance.stage = RoomGameStage.PLANNING;
  window.ROOM_WORLD = instance as unknown as typeof window.ROOM_WORLD;
});

describe("planning collision on spawn", () => {
  it("refuses a unit that would stand inside another", () => {
    instance.addUnits([place(100), place(120)]);

    expect(instance.units.list()).toHaveLength(1);
    expect(instance.units.list()[0]?.pos.x).toBe(100);
  });

  it("refuses a unit standing exactly at collision range", () => {
    instance.addUnits([place(100), place(150)]);

    expect(instance.units.list()).toHaveLength(1);
  });

  it("accepts a unit standing just beyond collision range", () => {
    instance.addUnits([place(100), place(151)]);

    expect(instance.units.list()).toHaveLength(2);
  });

  it("refuses a later spawn on an occupied point", () => {
    instance.addUnits([place(100)]);
    instance.addUnits([place(100, "infantry", Team.RED, false, 100)]);

    expect(instance.units.list()).toHaveLength(1);
  });

  it("refuses a hypothetical marker that would stand inside a real unit", () => {
    instance.addUnits([place(100), place(100, "infantry", Team.BLUE, true)]);

    expect(instance.units.list()).toHaveLength(1);
    expect(instance.units.list()[0]?.hypothetical).not.toBe(true);
  });

  it("lets a messenger share ground with a unit", () => {
    instance.addUnits([place(100), place(100, unitType.MESSENGER)]);

    expect(instance.units.list()).toHaveLength(2);
  });

  it("does not treat a messenger as occupying ground", () => {
    instance.addUnits([place(100, unitType.MESSENGER), place(100)]);

    expect(instance.units.list()).toHaveLength(2);
  });

  it("still lets war stack units, leaving separation to the tick", () => {
    instance.stage = RoomGameStage.WAR;
    instance.addUnits([place(100), place(100, "infantry", Team.RED, false, 110)]);

    expect(instance.units.list()).toHaveLength(2);
  });
});

describe("planning collision on move", () => {
  it("keeps a dragged unit from entering another", () => {
    instance.addUnits([place(100), place(200)]);
    const mover = instance.units.list().find((unit) => unit.pos.x === 100)!;
    mover.selected = true;

    mover.move({ x: 180, y: 100 });

    expect(mover.pos.x).toBe(100);
  });

  it("lets a dragged unit stand just beyond collision range", () => {
    instance.addUnits([place(100), place(200)]);
    const mover = instance.units.list().find((unit) => unit.pos.x === 100)!;
    mover.selected = true;

    mover.move({ x: 149, y: 100 });

    expect(mover.pos.x).toBe(149);
  });

  it("lets a dragged group keep its spacing", () => {
    instance.addUnits([place(100), place(160)]);
    const units = instance.units.list();
    for (const unit of units) unit.selected = true;

    expect(
      wouldPlanningMoveOverlap(units, (unit) => ({ x: unit.pos.x + 20, y: unit.pos.y })),
    ).toBe(false);

    for (const unit of units) {
      unit.move({ x: unit.pos.x + 20, y: unit.pos.y });
    }

    expect(units.map((unit) => unit.pos.x).sort((a, b) => a - b)).toEqual([120, 180]);
  });

  it("blocks a dragged group that would land on a unit that stays put", () => {
    instance.addUnits([place(100), place(160), place(240)]);
    const moving = instance.units.list().filter((unit) => unit.pos.x < 200);
    for (const unit of moving) unit.selected = true;

    expect(
      wouldPlanningMoveOverlap(moving, (unit) => ({ x: unit.pos.x + 80, y: unit.pos.y })),
    ).toBe(true);
  });
});

describe("planning occupancy helper", () => {
  it("reports the umpire overlap at collision range", () => {
    instance.addUnits([place(100)]);

    expect(isPlanningPositionOccupiedByUnit({ x: 150, y: 100 })).toBe(true);
    expect(isPlanningPositionOccupiedByUnit({ x: 151, y: 100 })).toBe(false);
  });
});
