import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import { world } from "@/engine/world/world";
import type { BaseUnit } from "@/engine/units/baseUnit";
import type { unitstate } from "@/engine/units/types";
import { FollowCommand } from "@/engine/units/commands/followCommand";
import { MoveCommand } from "@/engine/units/commands/moveCommand";
import { UnitCommandTypes } from "@/engine/units/enums/UnitCommandTypes";
import { processUnitCommands } from "@/engine/world/runTurnStep";
import defaultResourcePack from "../../../../public/assets/default_resourcepack.json";

let instance: world;

function place(id: string, x: number, over: Partial<unitstate> = {}): BaseUnit {
  return instance.units.upsert({
    id, type: "infantry", team: Team.RED, pos: { x, y: 500 }, ...over,
  } as unitstate);
}

function moveTo(x: number) {
  return new MoveCommand({
    target: { x, y: 500 }, modifier: null, abilities: [], orderIndex: 0, uniqueId: "m", isPatrol: false,
  });
}

const follow = () => new FollowCommand({ targets: ["target"], distanceMeters: 100 });

function minutes(count: number) {
  for (let step = 0; step < count; step += 1) processUnitCommands(instance, 60);
}

const types = (unit: BaseUnit) => unit.getCommands().map((command) => command.type);

beforeEach(() => {
  window.ROOM_PARAMS = {};
  window.CLIENT_SETTINGS = {} as unknown as typeof window.CLIENT_SETTINGS;
  window.ROOM_SETTINGS = {} as unknown as typeof window.ROOM_SETTINGS;
  window.PLAYER = { name: "admin", team: Team.ADMIN };
  window.RESOURCEPACK = defaultResourcePack as unknown as typeof window.RESOURCEPACK;
  instance = new world({ imageUrl: "", heightMapUrl: "", width: 1000, height: 1000, metersPerPixel: 5 });
  instance.stage = RoomGameStage.WAR;
  instance.time = "1882-06-12 09:00:00";
  window.ROOM_WORLD = instance as unknown as typeof window.ROOM_WORLD;
});

describe("follow order", () => {
  it("walks up to the ordered distance and stays on the order", () => {
    const unit = place("unit", 300);
    place("target", 500);
    unit.setCommands([follow()]);
    minutes(1);
    expect(unit.pos.x).toBeGreaterThan(300);
    minutes(40);
    expect(Math.abs(unit.pos.x - 480)).toBeLessThanOrEqual(1);
    expect(types(unit)).toContain(UnitCommandTypes.Follow);
  });

  it("goes on after a target that marches away", () => {
    const unit = place("unit", 300);
    const target = place("target", 320);
    unit.setCommands([follow()]);
    target.setCommands([moveTo(600)]);
    minutes(60);
    expect(target.pos.x).toBeCloseTo(600, 0);
    expect(Math.abs(unit.pos.x - 580)).toBeLessThanOrEqual(1);
  });

  it("finishes its own move first", () => {
    const unit = place("unit", 300);
    place("target", 600);
    unit.setCommands([follow(), moveTo(200)]);
    minutes(3);
    expect(unit.pos.x).toBeLessThan(300);
    minutes(40);
    expect(unit.pos.x).toBeGreaterThan(300);
  });

  it("fires at an enemy on the way", () => {
    const unit = place("unit", 300, { autoAttack: true });
    place("target", 600);
    const foe = place("foe", 340, { team: Team.BLUE });
    const hp = foe.hp;
    unit.setCommands([follow()]);
    unit.setFormation("springing");
    minutes(3);
    expect(unit.pos.x).toBeGreaterThan(300);
    expect(foe.hp).toBeLessThan(hp);
  });

  it("breaks camp before setting off", () => {
    const unit = place("unit", 300, { formation: "rest" });
    place("target", 600);
    unit.setCommands([follow()]);
    minutes(29);
    expect(unit.pos.x).toBe(300);
    minutes(3);
    expect(unit.getFormation()).toBe("default");
    expect(unit.pos.x).toBeGreaterThan(300);
  });

  it("ends when there is nobody left to follow", () => {
    const unit = place("unit", 300);
    place("target", 600);
    unit.setCommands([follow()]);
    minutes(2);
    instance.units.remove("target");
    minutes(1);
    expect(unit.getCommands()).toEqual([]);
  });
});
