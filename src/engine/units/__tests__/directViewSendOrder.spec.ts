// The engine barrel has to be initialized first: baseUnit and the engine index
// import each other, and the app happens to load the index first.
import "@/engine";
import { describe, expect, it } from "vitest";
import type { commandstate } from "@/engine";
import { unitType } from "@/engine/units/types";
import type { BaseUnit } from "@/engine/units/baseUnit";
import type { BaseCommand } from "@/engine/units/commands/baseCommand";
import { createUnitCommand } from "@/engine/units/commands";
import { UnitCommandTypes } from "@/engine/units/enums/UnitCommandTypes";
import { applyDirectViewSendOrder } from "@/engine/units/directViewSendOrder";

type AnyCommand = BaseCommand<UnitCommandTypes, unknown>;

function createUnit(id: string, overrides: Partial<BaseUnit> = {}): BaseUnit {
  const commands: AnyCommand[] = [];
  const unit = {
    id,
    type: "infantry",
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
    ...overrides,
  };
  return unit as unknown as BaseUnit;
}

function moveTo(x: number, y: number): commandstate {
  return {
    type: UnitCommandTypes.Move,
    status: "pending",
    state: {
      target: { x, y },
      modifier: null,
      abilities: [],
      orderIndex: 0,
      uniqueId: "order-1",
      isPatrol: false,
    },
  } as commandstate;
}

function waitFor(seconds: number): commandstate {
  return {
    type: UnitCommandTypes.Wait,
    status: "pending",
    state: { wait: seconds, elapsed: 0 },
  } as unknown as commandstate;
}

function attack(targetId: string): commandstate {
  return {
    type: UnitCommandTypes.Attack,
    status: "pending",
    state: {
      targets: [targetId],
      damageModifier: 1,
      radiusModifier: 1,
      abilities: [],
      inaccuracyPoint: null,
    },
  } as unknown as commandstate;
}

function commandTypes(unit: BaseUnit): string[] {
  return unit.getCommands().map((command) => command.type);
}

describe("applyDirectViewSendOrder", () => {
  it("ignores a surrendered unit and leaves its wait in place", () => {
    const unit = createUnit("unit-a", { isRetreat: true });
    unit.addCommand(waitFor(30));

    expect(applyDirectViewSendOrder(unit, [moveTo(4, 4)])).toBe(false);
    expect(commandTypes(unit)).toEqual([UnitCommandTypes.Wait]);
    expect(unit.manualEnvironment).toEqual({ some: "value" });
  });

  it("ignores a dead unit", () => {
    const unit = createUnit("unit-a", { alive: false });
    unit.addCommand(waitFor(30));

    expect(applyDirectViewSendOrder(unit, [moveTo(4, 4)])).toBe(false);
    expect(commandTypes(unit)).toEqual([UnitCommandTypes.Wait]);
  });

  it("ignores a messenger", () => {
    const unit = createUnit("unit-a", { type: unitType.MESSENGER });
    unit.addCommand(waitFor(30));

    expect(applyDirectViewSendOrder(unit, [moveTo(4, 4)])).toBe(false);
    expect(commandTypes(unit)).toEqual([UnitCommandTypes.Wait]);
  });

  it("applies a wait order and clears the rest of the queue", () => {
    const unit = createUnit("unit-a");
    unit.addCommand(moveTo(1, 1));

    expect(applyDirectViewSendOrder(unit, [waitFor(45)])).toBe(true);
    expect(commandTypes(unit)).toEqual([UnitCommandTypes.Wait]);
    expect(unit.manualEnvironment).toBeNull();
  });

  it("replaces a standing wait when a move arrives", () => {
    const unit = createUnit("unit-a");
    unit.addCommand(waitFor(0));

    expect(applyDirectViewSendOrder(unit, [moveTo(8, 2)])).toBe(true);
    expect(commandTypes(unit)).toEqual([UnitCommandTypes.Move]);
  });

  it("replaces a standing wait when an attack arrives", () => {
    const unit = createUnit("unit-a");
    unit.addCommand(waitFor(12));

    expect(applyDirectViewSendOrder(unit, [attack("enemy")])).toBe(true);
    expect(commandTypes(unit)).toEqual([UnitCommandTypes.Attack]);
  });

  it("clears wait when the payload is empty", () => {
    const unit = createUnit("unit-a");
    unit.addCommand(waitFor(12));
    unit.addCommand(moveTo(3, 3));

    expect(applyDirectViewSendOrder(unit, [])).toBe(true);
    expect(commandTypes(unit)).toEqual([]);
    expect(unit.manualEnvironment).toBeNull();
  });
});
