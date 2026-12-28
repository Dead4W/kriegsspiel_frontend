// The engine barrel has to be initialized first: baseUnit and the engine index
// import each other, and the app happens to load the index first.
import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import { world } from "@/engine/world/world";
import type { BaseUnit } from "@/engine/units/baseUnit";
import type { unitstate } from "@/engine/units/types";
import { AttackCommand } from "@/engine/units/commands/attackCommand";
import { applyAutoEnvironment } from "@/engine/units/autoEnvironment";
import { processUnitCommands } from "@/engine/world/runTurnStep";
import defaultResourcePack from "../../../../public/assets/default_resourcepack.json";

const MAP_WIDTH = 800;
const MAP_HEIGHT = 200;
const STAND_X = 100;
const STAND_Y = 100;

let instance: world;

function createUnit(overrides: Partial<unitstate> = {}): BaseUnit {
  return instance.units.upsert({
    id: "unit-1",
    type: "infantry",
    team: Team.RED,
    pos: { x: STAND_X, y: STAND_Y },
    ...overrides,
  } as unitstate);
}

function paintEntity(entity: string) {
  const pixels = new Uint8Array(MAP_WIDTH * MAP_HEIGHT);
  const half = 12;
  for (let y = STAND_Y - half; y <= STAND_Y + half; y += 1) {
    for (let x = STAND_X - half; x <= STAND_X + half; x += 1) {
      pixels[(y * MAP_WIDTH) + x] = 1;
    }
  }
  instance.setObjectNavMeshDecoded(MAP_WIDTH, MAP_HEIGHT, ["", entity], pixels);
}

function orderAttack(unit: BaseUnit, target: BaseUnit | null, inaccuracy = false) {
  unit.setCommands([
    new AttackCommand({
      targets: target ? [target.id] : [],
      damageModifier: 1,
      abilities: inaccuracy ? ["inaccuracy_fire"] : [],
      inaccuracyPoint: inaccuracy ? { x: 400, y: STAND_Y } : null,
    }),
  ]);
}

beforeEach(() => {
  window.ROOM_PARAMS = {};
  window.ROOM_SETTINGS = {} as unknown as typeof window.ROOM_SETTINGS;
  window.PLAYER = { name: "red", team: Team.RED };
  window.RESOURCEPACK = defaultResourcePack as unknown as typeof window.RESOURCEPACK;

  instance = new world({
    imageUrl: "",
    heightMapUrl: "",
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    metersPerPixel: 1,
  });
  instance.stage = RoomGameStage.WAR;
  window.ROOM_WORLD = instance as unknown as typeof window.ROOM_WORLD;
});

describe("cant_attack_in_<entity>", () => {
  it("keeps artillery in a building until it has something to shoot", () => {
    paintEntity("building");
    const gun = createUnit({ id: "gun", type: "artillery" });

    applyAutoEnvironment(gun, "standing");

    expect(gun.envState).toEqual(["in_house"]);
  });

  it("drops the building environment while artillery has an attack target", () => {
    paintEntity("building");
    const gun = createUnit({ id: "gun", type: "artillery" });
    const enemy = createUnit({
      id: "enemy",
      team: Team.BLUE,
      pos: { x: 400, y: STAND_Y },
    });
    orderAttack(gun, enemy);

    applyAutoEnvironment(gun, "standing");

    expect(gun.envState).toEqual([]);
  });

  it("drops a red building the same way, including area fire", () => {
    paintEntity("red_building");
    const gun = createUnit({ id: "gun", type: "artillery" });
    orderAttack(gun, null, true);

    applyAutoEnvironment(gun, "standing");

    expect(gun.envState).toEqual([]);
  });

  it("stays in a building when the attack has no live target", () => {
    paintEntity("building");
    const gun = createUnit({ id: "gun", type: "artillery" });
    orderAttack(gun, null);

    applyAutoEnvironment(gun, "standing");

    expect(gun.envState).toEqual(["in_house"]);
  });

  it("still counts a plain house, and other unit types stay inside a building", () => {
    paintEntity("house");
    const gun = createUnit({ id: "gun", type: "artillery" });
    const enemy = createUnit({
      id: "enemy",
      team: Team.BLUE,
      pos: { x: 400, y: STAND_Y },
    });
    orderAttack(gun, enemy);
    applyAutoEnvironment(gun, "standing");
    expect(gun.envState).toEqual(["in_house"]);

    paintEntity("building");
    const infantry = createUnit({ id: "line", type: "infantry", pos: { x: STAND_X, y: STAND_Y } });
    orderAttack(infantry, enemy);
    applyAutoEnvironment(infantry, "standing");
    expect(infantry.envState).toEqual(["in_house"]);
  });

  it("leaves the building in the same step an auto-attack target appears", () => {
    paintEntity("building");
    const gun = createUnit({
      id: "gun",
      type: "artillery",
      autoAttack: true,
    });
    createUnit({
      id: "enemy",
      team: Team.BLUE,
      pos: { x: 280, y: STAND_Y },
    });

    processUnitCommands(instance, 60);

    expect(gun.envState).toEqual([]);
  });

  it("returns artillery to the building once auto-attack has nobody to shoot", () => {
    paintEntity("building");
    const gun = createUnit({
      id: "gun",
      type: "artillery",
      autoAttack: true,
      envState: [],
    });

    processUnitCommands(instance, 60);

    expect(gun.envState).toEqual(["in_house"]);
  });
});
