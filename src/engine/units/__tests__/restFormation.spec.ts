import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import { world } from "@/engine/world/world";
import type { BaseUnit } from "@/engine/units/baseUnit";
import type { commandstate, unitstate } from "@/engine/units/types";
import { MoveCommand } from "@/engine/units/commands/moveCommand";
import { RetreatCommand } from "@/engine/units/commands/retreatCommand";
import { applyDirectViewSendOrder } from "@/engine/units/directViewSendOrder";
import { cancelFormationChange, getOngoingFormationChange } from "@/engine/units/formationChange";
import { processUnitCommands } from "@/engine/world/runTurnStep";
import { fatigueDelta, getFatigueRatesPerMinute } from "@/engine/units/fatigue";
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
  const idle = { didMove: false, isAttacking: false };

  it("applies at once, but rests faster only after 30 minutes", () => {
    const unit = place();
    const base = fatigueDelta(unit, 3600, idle);
    applyChangeFormationOrder({ units: [unit], formation: "rest" });
    expect(unit.getFormation()).toBe("rest");
    expect(unit.damage).toBeCloseTo(unit.stats.damage * 0.5);
    minutes(29);
    expect(fatigueDelta(unit, 3600, idle)).toBeCloseTo(base);
    minutes(1);
    expect(unit.getCommands()).toHaveLength(0);
    expect(fatigueDelta(unit, 3600, idle)).toBeCloseTo(base * 2);
  });

  it("stays without the bonus until 30 minutes of leaving are over", () => {
    const unit = place({ formation: "rest" });
    applyChangeFormationOrder({ units: [unit], formation: "default" });
    minutes(29);
    expect(unit.getFormation()).toBe("rest");
    expect(fatigueDelta(unit, 3600, idle)).toBeCloseTo(-1);
    minutes(1);
    expect(unit.getFormation()).toBe("default");
  });

  it("is not finished early by an order that replaces the queue", () => {
    const unit = place();
    applyChangeFormationOrder({ units: [unit], formation: "rest" });
    minutes(10);
    applyDirectViewSendOrder(unit, []);
    minutes(19);
    expect(getOngoingFormationChange(unit)).not.toBeNull();
    minutes(1);
    expect(getOngoingFormationChange(unit)).toBeNull();
  });

  it("sets up in full before leaving, and is gone when called off", () => {
    const unit = place();
    applyChangeFormationOrder({ units: [unit], formation: "rest" });
    minutes(10);
    applyChangeFormationOrder({ units: [unit], formation: "default" });
    minutes(49);
    expect(unit.getFormation()).toBe("rest");
    minutes(1);
    expect(unit.getFormation()).toBe("default");

    applyChangeFormationOrder({ units: [unit], formation: "rest" });
    minutes(5);
    cancelFormationChange(unit);
    expect(unit.getFormation()).toBe("default");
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

  it("reports the rate of tiredness for what the unit is doing now", () => {
    const unit = place();
    expect(getFatigueRatesPerMinute(unit)).toEqual({ gain: 0, recovery: 1 / 60 });
    move(unit, 900);
    expect(getFatigueRatesPerMinute(unit).gain).toBeCloseTo(2 / 60);
    expect(getFatigueRatesPerMinute(unit).recovery).toBe(0);
    unit.clearCommands();
    unit.setFormation("rest");
    expect(getFatigueRatesPerMinute(unit).recovery).toBeCloseTo(2 / 60);
    move(unit, 900);
    expect(getFatigueRatesPerMinute(unit).gain).toBe(0);
  });

  it("does not hold a routed unit", () => {
    const unit = place({ formation: "rest" });
    unit.setCommands([new RetreatCommand({ elapsed: 0, duration: 3600 })]);
    minutes(1);
    expect(unit.getFormation()).toBe("default");
  });

  it("does not hold a unit routed while it breaks camp", () => {
    const unit = place({ formation: "rest" });
    applyChangeFormationOrder({ units: [unit], formation: "default" });
    minutes(5);
    unit.setCommands([new RetreatCommand({ elapsed: 0, duration: 3600 }), ...unit.getCommands()]);
    minutes(1);
    expect(unit.getFormation()).toBe("default");
    expect(getOngoingFormationChange(unit)).toBeNull();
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
