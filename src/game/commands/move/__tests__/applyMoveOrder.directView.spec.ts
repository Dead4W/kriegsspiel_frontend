// The engine barrel has to be initialized first: baseUnit and the engine index
// import each other, and the app happens to load the index first.
import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import type { commandstate } from "@/engine";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import type { BaseUnit } from "@/engine/units/baseUnit";
import type { BaseCommand } from "@/engine/units/commands/baseCommand";
import { createUnitCommand } from "@/engine/units/commands";
import { UnitCommandTypes } from "@/engine/units/enums/UnitCommandTypes";
import { applyMoveOrder } from "@/game/commands/move/applyMoveOrder";
import { buildMovePlan } from "@/game/commands/move/movePlan";

type AnyCommand = BaseCommand<UnitCommandTypes, unknown>;

function createUnit(id: string, overrides: Partial<BaseUnit> = {}): BaseUnit {
  const commands: AnyCommand[] = [];
  const unit = {
    id,
    pos: { x: 0, y: 0 },
    team: Team.RED,
    type: "infantry",
    directView: true,
    alive: true,
    isRetreat: false,
    manualEnvironment: { some: "value" },
    getCommands: () => commands,
    setCommands: (next: AnyCommand[]) => {
      commands.length = 0;
      commands.push(...next);
    },
    addCommand: (state: commandstate) => {
      commands.push(createUnitCommand(state) as AnyCommand);
    },
    setDirty: () => {},
    ...overrides,
  };
  return unit as unknown as BaseUnit;
}

function waitFor(seconds: number): commandstate {
  return {
    type: UnitCommandTypes.Wait,
    status: "pending",
    state: { wait: seconds, elapsed: 0 },
  } as unknown as commandstate;
}

function commandTypes(unit: BaseUnit): string[] {
  return unit.getCommands().map((command) => command.type);
}

beforeEach(() => {
  window.ROOM_PARAMS = {};
  window.ROOM_SETTINGS = {};
  window.PLAYER = { name: "red", team: Team.RED };
  window.ROOM_WORLD = {
    stage: RoomGameStage.WAR,
    hasObjectNavMeshMap: () => true,
  } as unknown as typeof window.ROOM_WORLD;
});

describe("applyMoveOrder direct view", () => {
  it("clears a standing wait when the player gives a move", () => {
    const unit = createUnit("unit-a");
    unit.addCommand(waitFor(40));
    const emitted: commandstate[][] = [];

    applyMoveOrder({
      movingUnits: [unit],
      routeTargets: [{ pos: { x: 10, y: 0 }, modifier: null }],
      plan: buildMovePlan([unit], { x: 10, y: 0 }),
      formationCenter: null,
      formationOffsets: {},
      moveMode: "column",
      smartPathEnabled: false,
      hasObjectMap: false,
      selectedAbilities: [],
      isPatrol: false,
      createUniqueId: () => "test-order",
      roomWorld: window.ROOM_WORLD,
      emitDirectViewOrder: ({ commands }) => {
        emitted.push(commands);
      },
      playerTeam: Team.RED,
      metersPerPixel: 1,
    });

    expect(commandTypes(unit)).toEqual([UnitCommandTypes.Move]);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.map((command) => command.type)).toEqual([UnitCommandTypes.Move]);
  });

  it("does not replace orders on a surrendered unit", () => {
    const unit = createUnit("unit-a", { isRetreat: true });
    unit.addCommand(waitFor(40));
    const emitted: commandstate[][] = [];

    applyMoveOrder({
      movingUnits: [unit],
      routeTargets: [{ pos: { x: 10, y: 0 }, modifier: null }],
      plan: buildMovePlan([unit], { x: 10, y: 0 }),
      formationCenter: null,
      formationOffsets: {},
      moveMode: "column",
      smartPathEnabled: false,
      hasObjectMap: false,
      selectedAbilities: [],
      isPatrol: false,
      createUniqueId: () => "test-order",
      roomWorld: window.ROOM_WORLD,
      emitDirectViewOrder: ({ commands }) => {
        emitted.push(commands);
      },
      playerTeam: Team.RED,
      metersPerPixel: 1,
    });

    expect(commandTypes(unit)).toEqual([UnitCommandTypes.Wait]);
    expect(emitted).toEqual([]);
  });
});
