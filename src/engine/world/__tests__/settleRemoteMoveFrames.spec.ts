import "@/engine";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { GenericUnit } from "@/engine/units/genericUnit";
import type { UnitStats } from "@/engine/units/baseUnit";
import { unitType } from "@/engine/units/types";
import { world } from "@/engine/world/world";
import { prepareIncomingUnitUpdate } from "@/engine/world/remoteUnitIngest";

const stats: UnitStats = {
  maxHp: 10,
  damage: 1,
  speed: 1,
  takeDamageMod: 1,
  attackRange: 1,
  visionRange: 1,
  ammoMax: 1,
};

beforeEach(() => {
  window.PLAYER = { name: "umpire", team: Team.ADMIN };
  window.ROOM_WORLD = new world({
    imageUrl: "",
    heightMapUrl: "",
    width: 64,
    height: 64,
    metersPerPixel: 1,
  });
});

afterEach(() => {
  delete window.__UMP_NODE_WINDOW__;
});

function makeUnit(id: string, x: number, y: number) {
  return new GenericUnit(
    {
      id,
      type: "infantry",
      team: Team.BLUE,
      pos: { x, y },
    },
    { stats, abilities: [] },
  );
}

describe("settling remote move frames", () => {
  it("jumps a unit to the last queued frame", () => {
    const unit = makeUnit("line", 10, 20);
    unit.applyRemoteFrames([
      { t: 0, pos: { x: 10, y: 20 } },
      { t: 80, pos: { x: 400, y: 500 } },
    ]);

    expect(unit.hasPendingRemoteFrames()).toBe(true);
    expect(unit.pos).toEqual({ x: 10, y: 20 });

    expect(unit.settleRemoteMoveFrames()).toBe(true);
    expect(unit.pos).toEqual({ x: 400, y: 500 });
    expect(unit.hasPendingRemoteFrames()).toBe(false);
  });

  it("leaves a unit that was never animated", () => {
    const unit = makeUnit("still", 3, 4);
    expect(unit.settleRemoteMoveFrames()).toBe(false);
    expect(unit.pos).toEqual({ x: 3, y: 4 });
  });

  it("a headless dirty flush sends the destination, not the spawn", () => {
    window.__UMP_NODE_WINDOW__ = true;
    const unit = window.ROOM_WORLD.units.upsert({
      id: "general",
      type: unitType.GENERAL,
      team: Team.BLUE,
      pos: { x: 10, y: 20 },
    }, "remote");
    unit.applyRemoteFrames([
      { t: 0, pos: { x: 10, y: 20 } },
      { t: 80, pos: { x: 400, y: 500 } },
    ]);
    unit.setAutoAttack(true);

    const dirty = window.ROOM_WORLD.units.getDirty();
    expect(dirty).toHaveLength(1);
    expect(dirty[0]!.unit.pos).toEqual({ x: 400, y: 500 });
    expect(dirty[0]!.frames).toEqual([]);
  });
});

describe("angle of a remotely moved unit", () => {
  const base = { id: "line", type: unitType.GENERAL, team: Team.BLUE };
  const frames = [
    { t: 0, pos: { x: 10, y: 10 } },
    { t: 80, pos: { x: 40, y: 10 } },
  ];
  const receive = (angle: number, x: number, withFrames: boolean) => {
    const units = window.ROOM_WORLD.units;
    const { state, queueFrames } = prepareIncomingUnitUpdate(
      { ...base, pos: { x, y: 10 }, angle }, withFrames ? frames : undefined, units.get("line")?.pos,
    );
    const unit = units.upsert(state, "remote");
    if (queueFrames) unit.applyRemoteFrames(queueFrames);
    return unit;
  };
  const finish = () => window.ROOM_WORLD.units.syncRemoteMoveFrames(performance.now() + 1_000);

  it("is the sender's one, not the direction of the drag", () => {
    receive(1, 10, false);
    const unit = receive(1, 40, true);
    finish();
    expect(unit.pos).toEqual({ x: 40, y: 10 });
    expect(unit.angle).toBe(1);
    expect(window.ROOM_WORLD.units.getDirty()).toEqual([]);
  });

  it("keeps a turn that arrives while the unit is still moving", () => {
    receive(1, 10, false);
    receive(1, 40, true);
    const unit = receive(2, 40, false);
    finish();
    expect(unit.angle).toBe(2);
  });
});
