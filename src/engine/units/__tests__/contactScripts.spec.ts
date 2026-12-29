// The engine barrel has to be initialized first: baseUnit and the engine index
// import each other, and the app happens to load the index first.
import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import { world } from "@/engine/world/world";
import type { BaseUnit } from "@/engine/units/baseUnit";
import type { commandstate, unitstate } from "@/engine/units/types";
import { CommandStatus } from "@/engine/units/commands/baseCommand";
import { MoveCommand } from "@/engine/units/commands/moveCommand";
import { UnitCommandTypes } from "@/engine/units/enums/UnitCommandTypes";
import { processUnitCommands } from "@/engine/world/runTurnStep";
import { applyDirectViewSendOrder } from "@/engine/units/directViewSendOrder";
import { applyLocalOrderPlan } from "@/engine/units/orderApply";
import { readContactScriptOrder, type ContactScriptType } from "@/engine/units/contactScripts/types";
import defaultResourcePack from "../../../../public/assets/default_resourcepack.json";

const SIZE = 1000;
const METERS = 5;

let instance: world;

function place(id: string, team: Team, x: number, over: Partial<unitstate> = {}): BaseUnit {
  return instance.units.upsert({
    id, type: "infantry", team, pos: { x, y: 500 }, ...over,
  } as unitstate);
}

function script(name: ContactScriptType | null, over: object = {}): commandstate {
  return {
    type: UnitCommandTypes.ContactScript,
    status: CommandStatus.Pending,
    state: { script: name, ...over },
  } as commandstate;
}

function move(x: number, y = 500): commandstate {
  return new MoveCommand({
    target: { x, y }, modifier: null, abilities: [], orderIndex: 0, uniqueId: `to-${x}`, isPatrol: false,
  }).getState() as commandstate;
}

const order = (unit: BaseUnit, ...commands: commandstate[]) => (
  applyLocalOrderPlan({ unitId: unit.id, commands }, unit)
);

function minutes(count: number) {
  for (let step = 0; step < count; step += 1) {
    processUnitCommands(instance, 60);
    instance.skipTime(60, false);
  }
}

const metersBetween = (a: BaseUnit, b: BaseUnit) => (
  Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) * METERS
);

beforeEach(() => {
  window.ROOM_PARAMS = {};
  window.CLIENT_SETTINGS = {} as unknown as typeof window.CLIENT_SETTINGS;
  window.ROOM_SETTINGS = {} as unknown as typeof window.ROOM_SETTINGS;
  window.PLAYER = { name: "admin", team: Team.ADMIN };
  window.RESOURCEPACK = defaultResourcePack as unknown as typeof window.RESOURCEPACK;
  instance = new world({
    imageUrl: "", heightMapUrl: "", width: SIZE, height: SIZE, metersPerPixel: METERS,
  });
  instance.stage = RoomGameStage.WAR;
  instance.time = "1882-06-12 09:00:00";
  instance.setObjectNavMeshDecoded(SIZE, SIZE, ["", "forest"], new Uint8Array(SIZE * SIZE));
  window.ROOM_WORLD = instance as unknown as typeof window.ROOM_WORLD;
});

describe("contact script order", () => {
  it("is read only when it names a script the engine has", () => {
    expect(readContactScriptOrder({ script: "dance" })).toBeNull();
    expect(readContactScriptOrder(null)).toBeNull();
    expect(readContactScriptOrder({ script: "scout", rally: { x: "a", y: 1 }, maxLoss: 9 })).toEqual({
      script: "scout", rally: null, rangeMeters: 900, maxLoss: 1,
    });
  });

  it("does nothing to a unit raised without the flag", () => {
    const unit = place("line", Team.RED, 300);
    order(unit, script("hold"));
    minutes(1);
    expect(unit.contactScript).toBeNull();
    expect(unit.getCommands()).toHaveLength(0);
  });

  it("takes effect where it stands in the queue, and can be taken away", () => {
    const unit = place("line", Team.RED, 300, { scripted: true });
    order(unit, move(332), script("hold"));
    minutes(1);
    expect(unit.contactScript).toBeNull();
    minutes(2);
    expect(unit.contactScript?.script).toBe("hold");
    order(unit, script(null));
    minutes(1);
    expect(unit.contactScript).toBeNull();
  });

  it("survives being saved and loaded, a contact in progress included", () => {
    const unit = place("line", Team.RED, 300, { scripted: true });
    place("foe", Team.BLUE, 400);
    order(unit, script("hold"));
    minutes(2);
    const saved = JSON.parse(JSON.stringify(unit.toState())) as unitstate;
    expect(saved.scripted).toBe(true);
    const loaded = instance.units.upsert({ ...saved, id: "copy" });
    expect(loaded.contactScript).toEqual(unit.contactScript);
    expect(loaded.contactScript?.phase).toBe("engaged");
  });
});

describe("contact script on the board", () => {
  it("hold: stops the march, fights, and goes on when it is over", () => {
    const unit = place("line", Team.RED, 300, { scripted: true });
    const foe = place("foe", Team.BLUE, 560);
    order(unit, script("hold"), move(900));
    minutes(12);
    expect(unit.contactScript?.phase).toBe("engaged");
    expect(unit.autoAttack).toBe(true);
    const stood = unit.pos.x;
    minutes(2);
    expect(unit.pos.x).toBe(stood);

    instance.units.remove(foe.id);
    minutes(14);
    expect(unit.contactScript?.phase).toBe("waiting");
    expect(unit.pos.x).toBeGreaterThan(stood);
    expect(unit.autoAttack).toBe(false);
  });

  it("scout: tells the general what it saw, and gets away unfought", () => {
    place("chief", Team.RED, 50, { type: "general" });
    const unit = place("eyes", Team.RED, 300, { scripted: true, type: "cavalry" });
    const foe = place("foe", Team.BLUE, 620);
    order(unit, script("scout", { rally: { x: 100, y: 500 } }), move(900));
    minutes(10);
    const report = instance.messages.list().find((message) => message.observation);
    expect(report?.team).toBe(Team.RED);
    expect(report?.observation?.seen.map((seen) => seen.unitId)).toEqual([foe.id]);
    expect(report?.observation?.reporters[0]?.unitId).toBe(unit.id);
    expect(instance.units.list().some((other) => other.type === "messenger")).toBe(true);

    minutes(15);
    expect(metersBetween(unit, foe)).toBeGreaterThan(1200);
    expect(instance.messages.list().filter((message) => message.observation)).toHaveLength(1);
  });

  it("ambush: holds fire until he is near", () => {
    const unit = place("line", Team.RED, 300, { scripted: true, autoAttack: true });
    order(unit, script("ambush", { rangeMeters: 400 }));
    minutes(1);
    const foe = place("foe", Team.BLUE, 450);
    minutes(4);
    expect(unit.autoAttack).toBe(false);
    expect(foe.hp).toBe(64);
    foe.pos = { x: 370, y: 500 };
    minutes(3);
    expect(unit.autoAttack).toBe(true);
    expect(foe.hp).toBeLessThan(64);
  });

  it("delay: steps back towards the rally point when he comes close", () => {
    const unit = place("line", Team.RED, 500, { scripted: true });
    place("foe", Team.BLUE, 570);
    order(unit, script("delay", { rally: { x: 100, y: 500 }, rangeMeters: 500 }));
    minutes(4);
    expect(unit.pos.x).toBeLessThan(500);
  });

  it("feint: closes to the range named, then leaves", () => {
    const unit = place("line", Team.RED, 300, { scripted: true });
    const foe = place("foe", Team.BLUE, 480);
    order(unit, script("feint", { rally: { x: 100, y: 500 }, rangeMeters: 700, maxLoss: 1 }));
    minutes(6);
    expect(unit.pos.x).toBeGreaterThan(330);
    expect(foe.hp).toBeLessThan(64);
    minutes(30);
    expect(unit.contactScript?.phase).not.toBe("engaged");
    expect(unit.pos.x).toBeLessThan(200);
  });

  it("support: goes to a friend who is fighting", () => {
    const friend = place("friend", Team.RED, 500, { autoAttack: true });
    place("foe", Team.BLUE, 600);
    const unit = place("line", Team.RED, 330, { scripted: true });
    order(unit, script("support"));
    minutes(12);
    expect(metersBetween(unit, friend)).toBeLessThan(850);
    expect(unit.contactScript?.phase).toBe("engaged");
  });

  it("a new order in the middle of a contact is obeyed, not the script", () => {
    const unit = place("line", Team.RED, 300, { scripted: true });
    place("foe", Team.BLUE, 400);
    order(unit, script("hold"));
    minutes(2);
    applyDirectViewSendOrder(unit, [move(300, 700)]);
    expect(unit.contactScript?.phase).toBe("overruled");
    minutes(5);
    expect(unit.pos.y).toBeGreaterThan(540);
  });

  it("waits while the general has the unit in reach, and hands it back to him", () => {
    const unit = place("line", Team.RED, 300, { scripted: true, autoAttack: true });
    place("foe", Team.BLUE, 460);
    unit.directView = true;
    order(unit, script("scout", { rally: { x: 100, y: 500 } }));
    minutes(4);
    expect(unit.pos.x).toBe(300);
    expect(unit.contactScript?.phase).toBe("waiting");

    unit.directView = false;
    minutes(3);
    expect(unit.contactScript?.phase).toBe("leaving");
    expect(unit.autoAttack).toBe(false);

    unit.directView = true;
    minutes(1);
    expect(unit.contactScript?.phase).toBe("waiting");
    expect(unit.autoAttack).toBe(true);
  });

  it("is carried out by the umpire alone", () => {
    const unit = place("line", Team.RED, 300, { scripted: true });
    place("foe", Team.BLUE, 400);
    order(unit, script("scout"));
    window.PLAYER = { name: "red", team: Team.RED, isBot: true };
    minutes(4);
    expect(unit.pos.x).toBe(300);
    expect(instance.messages.list()).toHaveLength(0);
  });

  it("answers for the unit, so the contact is not put to anybody else", () => {
    const heard: string[] = [];
    instance.events.on("ai_trigger", ({ unitId }) => heard.push(unitId));
    const unit = place("line", Team.RED, 300, { scripted: true });
    place("plain", Team.RED, 280);
    place("foe", Team.BLUE, 420);
    unit.contactScript = null;
    order(unit, script("hold"));
    minutes(1);
    heard.length = 0;
    place("second", Team.BLUE, 430);
    minutes(1);
    expect(heard).toContain("plain");
    expect(heard).not.toContain("line");
  });
});
