import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import type { commandstate } from "@/engine";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import type { BaseUnit } from "@/engine/units/baseUnit";
import { createUnitCommand } from "@/engine/units/commands";
import type { MoveCommandState } from "@/engine/units/commands/moveCommand";
import { getPlannedAngle } from "@/engine/units/plannedAngle";
import {
  applyMoveOrder,
  buildMoveFormationCenter,
  buildMoveFormationOffsets,
  buildMovePlan,
  type MoveRoutePoint,
} from "@/game/commands/move";

function createUnit(id: string, x: number, y: number, angle: number): BaseUnit {
  const commands: unknown[] = [];
  return {
    id, pos: { x, y }, angle, team: Team.RED, type: "infantry",
    getCommands: () => commands,
    addCommand: (state: commandstate) => commands.push(createUnitCommand(state)),
    setDirty: () => {},
  } as unknown as BaseUnit;
}

function order(units: BaseUnit[], routeTargets: MoveRoutePoint[]) {
  applyMoveOrder({
    movingUnits: units,
    routeTargets,
    plan: buildMovePlan(units, routeTargets[0]!.pos),
    formationOffsets: buildMoveFormationOffsets(units, buildMoveFormationCenter(units)),
    moveMode: "formation",
    smartPathEnabled: false,
    hasObjectMap: false,
    selectedAbilities: [],
    isPatrol: false,
    createUniqueId: () => "order",
    roomWorld: window.ROOM_WORLD,
    emitDirectViewOrder: () => {},
    playerTeam: Team.ADMIN,
    metersPerPixel: 1,
  });
}

const moves = (unit: BaseUnit) =>
  unit.getCommands().map((command) => command.getState().state as MoveCommandState);

beforeEach(() => {
  window.ROOM_PARAMS = {};
  window.ROOM_SETTINGS = {};
  window.PLAYER = { name: "umpire", team: Team.ADMIN };
  window.ROOM_WORLD = {
    stage: RoomGameStage.WAR,
    hasObjectNavMeshMap: () => false,
  } as unknown as typeof window.ROOM_WORLD;
});

describe("formation move order", () => {
  it("keeps the shape and the unit angles on a route with turns", () => {
    const left = createUnit("a", 0, 0, 1);
    const right = createUnit("b", 100, 0, 2);
    order([left, right], [{ pos: { x: 50, y: 300 } }, { pos: { x: 500, y: 300 } }]);

    expect(moves(left).map((move) => move.target)).toEqual([{ x: 0, y: 300 }, { x: 450, y: 300 }]);
    expect(moves(right).map((move) => move.target)).toEqual([{ x: 100, y: 300 }, { x: 550, y: 300 }]);
    expect(getPlannedAngle(left)).toBe(1);
    expect(getPlannedAngle(right)).toBe(2);
  });

  it("turns the whole formation around its centre", () => {
    const left = createUnit("a", 0, 0, 0);
    const right = createUnit("b", 100, 0, 0);
    order([left, right], [{ pos: { x: 50, y: 0 }, rotation: Math.PI / 2 }]);

    expect(moves(left)[0]!.target.x).toBeCloseTo(50);
    expect(moves(left)[0]!.target.y).toBeCloseTo(-50);
    expect(moves(right)[0]!.target.y).toBeCloseTo(50);
    expect(getPlannedAngle(right)).toBeCloseTo(Math.PI / 2);
  });
});
