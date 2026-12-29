import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import { world } from "@/engine/world/world";
import type { BaseUnit } from "@/engine/units/baseUnit";
import type { commandstate, unitstate } from "@/engine/units/types";
import { MoveCommand } from "@/engine/units/commands/moveCommand";
import { RetreatCommand } from "@/engine/units/commands/retreatCommand";
import { processUnitCommands } from "@/engine/world/runTurnStep";
import { fatigueDelta } from "@/engine/units/fatigue";
import { applyChangeFormationOrder } from "@/game/commands/changeFormation";
import defaultResourcePack from "../../../../public/assets/default_resourcepack.json";

let instance: world;

function place(over: Partial<unitstate> = {}): BaseUnit {
  return instance.units.upsert({
    id: "unit", type: "infantry", team: Team.RED, pos: { x: 300, y: 500 }, ...over,
  } as unitstate);
}

function move(unit: BaseUnit, x: number) {
  unit.addCommand(new MoveCommand({
    target: { x, y: 500 }, modifier: null, abilities: [], orderIndex: 0, uniqueId: "m", isPatrol: false,
  }).getState() as commandstate);
}

function minutes(count: number) {
  for (let step = 0; step < count; step += 1) {
    processUnitCommands(instance, 60);
    instance.skipTime(60, false);
  }
}

beforeEach(() => {
  window.ROOM_PARAMS = {};
  window.CLIENT_SETTINGS = {} as unknown as typeof window.CLIENT_SETTINGS;
  window.ROOM_SETTINGS = {} as unknown as typeof window.ROOM_SETTINGS;
  window.PLAYER = { name: "admin", team: Team.ADMIN };
  window.RESOURCEPACK = defaultResourcePack as unknown as typeof window.RESOURCEPACK;
  instance = new world({
    imageUrl: "", heightMapUrl: "", width: 1000, height: 1000, metersPerPixel: 5,
  });
  instance.stage = RoomGameStage.WAR;
  instance.time = "1882-06-12 09:00:00";
  window.ROOM_WORLD = instance as unknown as typeof window.ROOM_WORLD;
});

describe("rest formation", () => {
  it("takes 30 minutes to enter while a later move waits", () => {
    const unit = place();
    applyChangeFormationOrder({ units: [unit], formation: "rest" });
    minutes(29);
    expect(unit.getFormation()).toBe("default");
    minutes(1);
    expect(unit.getFormation()).toBe("rest");
    expect(unit.damage).toBeCloseTo(unit.stats.damage * 0.5);
  });

  it("breaks camp for 30 minutes before a move", () => {
    const unit = place({ type: "cavalry", formation: "rest" });
    move(unit, 900);
    minutes(29);
    expect(unit.getFormation()).toBe("rest");
    expect(unit.pos.x).toBe(300);
    minutes(2);
    expect(unit.getFormation()).toBe("onHorse");
    expect(unit.pos.x).toBeGreaterThan(300);
  });

  it("fires while changing formation, with a move waiting in the queue", () => {
    const unit = place({ autoAttack: true });
    const foe = place({ id: "foe", team: Team.BLUE, pos: { x: 340, y: 500 } } as Partial<unitstate>);
    applyChangeFormationOrder({ units: [unit], formation: "rest" });
    move(unit, 900);
    const hp = foe.hp;
    minutes(3);
    expect(unit.pos.x).toBe(300);
    expect(foe.hp).toBeLessThan(hp);
  });

  it("leaves before the moves already queued", () => {
    const unit = place({ formation: "rest" });
    move(unit, 900);
    applyChangeFormationOrder({ units: [unit], formation: "springing" });
    minutes(31);
    expect(unit.getFormation()).toBe("springing");
    expect(unit.pos.x).toBeGreaterThan(300);
  });

  it("does not hold a routed unit", () => {
    const unit = place({ formation: "rest" });
    unit.setCommands([new RetreatCommand({ elapsed: 0, duration: 3600 })]);
    minutes(1);
    expect(unit.getFormation()).toBe("default");
  });

  it("recovers twice as fast, and no faster in a house", () => {
    const step = { didMove: false, isAttacking: false };
    const unit = place();
    const base = fatigueDelta(unit, 3600, step);
    unit.setFormation("rest");
    expect(fatigueDelta(unit, 3600, step)).toBeCloseTo(base * 2);
    unit.envState = ["in_house"];
    expect(fatigueDelta(unit, 3600, step)).toBeCloseTo(base * 2);
    expect(unit.damage).toBeCloseTo(unit.stats.damage * 0.5);
  });
});
