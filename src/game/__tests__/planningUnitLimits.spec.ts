// The engine barrel has to be initialized first: baseUnit and the engine index
// import each other, and the app happens to load the index first.
import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import { world } from "@/engine/world/world";
import {
  findTeamPointsViolations,
  findTeamUnitLimitViolations,
  getTeamPointsBudget,
} from "@/game/planningSpawns";
import { createUnitLimitsDraft, seedShopDraft, toUnitLimitOptions } from "@/game/unitLimits";
import type { unitstate } from "@/engine/units/types";
import defaultResourcePack from "../../../public/assets/default_resourcepack.json";

/**
 * `teamUnitLimits` under a client that lays out several units at once.
 *
 * The spawn tool places one unit per call, so a batch is a path only a
 * programmatic client takes — which is how the whole allowance could be
 * halved without anyone noticing.
 */

function place(
  x: number,
  type = "marine",
  team: Team = Team.RED,
  hypothetical = false,
): unitstate {
  return {
    id: `${type}-${team}-${x}${hypothetical ? "-h" : ""}`,
    type,
    team,
    pos: { x, y: 100 },
    hypothetical: hypothetical || undefined,
  } as unknown as unitstate;
}

function countByType(instance: world): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const unit of instance.units.list()) {
    counts[unit.type] = (counts[unit.type] ?? 0) + 1;
  }
  return counts;
}

let instance: world;

beforeEach(() => {
  window.ROOM_PARAMS = {};
  window.ROOM_SETTINGS = {
    teamUnitLimits: { [Team.RED]: { marine: 3, militia: 0 } },
  } as unknown as typeof window.ROOM_SETTINGS;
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

describe("addUnits under teamUnitLimits", () => {
  it("accepts a batch up to the whole allowance", () => {
    instance.addUnits([place(100), place(160), place(220)]);

    expect(countByType(instance).marine).toBe(3);
  });

  it("stops the batch at the allowance and no earlier", () => {
    instance.addUnits([place(100), place(160), place(220), place(280), place(340)]);

    expect(countByType(instance).marine).toBe(3);
  });

  it("counts units already on the board against a later batch", () => {
    instance.addUnits([place(100), place(160)]);
    instance.addUnits([place(220), place(280)]);

    expect(countByType(instance).marine).toBe(3);
  });

  it("raises none of a type allowed none", () => {
    instance.addUnits([place(100, "militia"), place(160, "militia")]);

    expect(countByType(instance).militia).toBeUndefined();
  });

  it("leaves a type nobody limited alone", () => {
    instance.addUnits([place(100, "infantry"), place(160, "infantry"), place(220, "infantry")]);

    expect(countByType(instance).infantry).toBe(3);
  });
});

describe("who a placed unit may belong to", () => {
  it("refuses a player the other side's real force", () => {
    instance.addUnits([place(100, "infantry", Team.BLUE)]);

    expect(instance.units.list()).toHaveLength(0);
  });

  it("still refuses a real enemy unit once the war has started", () => {
    instance.stage = RoomGameStage.WAR;

    instance.addUnits([place(100, "infantry", Team.BLUE)]);

    expect(instance.units.list()).toHaveLength(0);
  });

  it("lets a player place a hypothetical opponent during planning", () => {
    instance.addUnits([place(100, "infantry", Team.BLUE, true)]);

    expect(instance.units.list()).toHaveLength(1);
    expect(instance.units.list()[0]?.hypothetical).toBe(true);
  });

  it("lets a player place a hypothetical opponent once the war has started", () => {
    instance.stage = RoomGameStage.WAR;

    instance.addUnits([place(100, "infantry", Team.BLUE, true)]);

    expect(instance.units.list()).toHaveLength(1);
  });

  it("does not spend the other side's allowance on a refused real unit", () => {
    window.ROOM_SETTINGS.teamUnitLimits = {
      [Team.RED]: { marine: 3 },
      [Team.BLUE]: { marine: 3 },
    };

    instance.addUnits([place(100, "marine", Team.BLUE), place(160), place(220), place(280)]);

    expect(countByType(instance).marine).toBe(3);
    expect(instance.units.list().every((unit) => unit.team === Team.RED)).toBe(true);
  });

  it("does not spend the other side's allowance on a hypothetical marker", () => {
    window.ROOM_SETTINGS.teamUnitLimits = {
      [Team.RED]: { marine: 3 },
      [Team.BLUE]: { marine: 1 },
    };

    instance.addUnits([
      place(100, "marine", Team.BLUE, true),
      place(160, "marine", Team.BLUE, true),
      place(220),
    ]);

    expect(instance.units.list().filter((unit) => unit.hypothetical)).toHaveLength(2);
    expect(instance.units.list().filter((unit) => unit.team === Team.RED)).toHaveLength(1);
  });

  it("lets the umpire lay out both sides", () => {
    window.PLAYER = { name: "umpire", team: Team.ADMIN };

    instance.addUnits([place(100, "infantry", Team.RED), place(160, "infantry", Team.BLUE)]);

    expect(instance.units.list()).toHaveLength(2);
  });
});

describe("where a unit may stand during planning", () => {
  beforeEach(() => {
    window.ROOM_SETTINGS = {
      ...window.ROOM_SETTINGS,
      perTeamSettings: {
        [Team.RED]: { spawns: [{ from: { x: 0, y: 0 }, to: { x: 200, y: 200 } }] },
        [Team.BLUE]: { spawns: [{ from: { x: 800, y: 800 }, to: { x: 1000, y: 1000 } }] },
      },
    } as unknown as typeof window.ROOM_SETTINGS;
  });

  it("keeps a player's own unit inside the spawn zone", () => {
    instance.addUnits([place(100, "infantry", Team.RED), place(400, "infantry", Team.RED)]);

    expect(instance.units.list()).toHaveLength(1);
    expect(instance.units.list()[0]?.pos.x).toBe(100);
  });

  it("lets a hypothetical opponent stand outside the spawn zone", () => {
    instance.addUnits([place(400, "infantry", Team.BLUE, true)]);

    expect(instance.units.list()).toHaveLength(1);
    expect(instance.units.list()[0]?.pos.x).toBe(400);
  });
});

describe("unit limits before war", () => {
  it("reports a side that stands over its allowance", () => {
    instance.addUnits([place(100, "infantry", Team.RED), place(160, "infantry", Team.RED)]);
    window.ROOM_SETTINGS.teamUnitLimits = {
      [Team.RED]: { infantry: 1 },
    };

    expect(findTeamUnitLimitViolations()).toEqual([
      { team: Team.RED, unitType: "infantry", used: 2, limit: 1 },
    ]);
  });

  it("does not count opponent markers against the allowance", () => {
    window.ROOM_SETTINGS.teamUnitLimits = {
      [Team.BLUE]: { infantry: 1 },
    };
    instance.addUnits([
      place(100, "infantry", Team.BLUE, true),
      place(160, "infantry", Team.BLUE, true),
    ]);

    expect(findTeamUnitLimitViolations()).toEqual([]);
  });
});

describe("the unit shop", () => {
  beforeEach(() => {
    window.ROOM_SETTINGS = {
      unitLimitMode: "shop",
      teamUnitPoints: { [Team.RED]: 50 },
      unitCosts: { infantry: 10, marine: 20, general: 500 },
      teamUnitLimits: { [Team.RED]: { marine: 1, general: 1 } },
    } as unknown as typeof window.ROOM_SETTINGS;
  });

  it("sells units until the points run out", () => {
    instance.addUnits([100, 160, 220, 280, 340, 400].map((x) => place(x, "infantry")));

    expect(countByType(instance).infantry).toBe(5);
    expect(getTeamPointsBudget(Team.RED)).toEqual({ team: Team.RED, spent: 50, points: 50 });
  });

  it("holds a type to its maximum even with points to spare", () => {
    instance.addUnits([place(100), place(160)]);

    expect(countByType(instance).marine).toBe(1);
  });

  it("holds the general to its limit and never charges for it", () => {
    instance.addUnits([place(100, "general"), place(160, "general")]);

    expect(countByType(instance).general).toBe(1);
    expect(getTeamPointsBudget(Team.RED)?.spent).toBe(0);
  });

  it("ignores points and costs while the limit is static", () => {
    window.ROOM_SETTINGS.unitLimitMode = "static";
    instance.addUnits([100, 160, 220, 280, 340, 400].map((x) => place(x, "infantry")));

    expect(countByType(instance).infantry).toBe(6);
  });

  it("stops charging once the war has started", () => {
    window.ROOM_SETTINGS.teamUnitPoints = { [Team.RED]: 0 };
    instance.stage = RoomGameStage.WAR;
    instance.addUnits([place(100, "infantry")]);

    expect(countByType(instance).infantry).toBe(1);
  });

  it("reports a side whose points were cut below its force", () => {
    instance.addUnits([place(100, "infantry"), place(160, "infantry")]);
    window.ROOM_SETTINGS.teamUnitPoints = { [Team.RED]: 15 };

    expect(findTeamPointsViolations()).toEqual([{ team: Team.RED, spent: 20, points: 15 }]);
  });
});

describe("editing the unit limit", () => {
  const types = ["infantry", "general", "custom"];

  it("stays static and unlimited unless told otherwise", () => {
    const options = toUnitLimitOptions(createUnitLimitsDraft(), types);

    expect(options.unitLimitMode).toBe("static");
    expect(options.teamUnitLimits).toEqual({ [Team.RED]: {}, [Team.BLUE]: {} });
  });

  it("prices every type but the general, which gets a limit instead", () => {
    const draft = createUnitLimitsDraft({ unitLimitMode: "shop" });
    seedShopDraft(draft, types);
    const options = toUnitLimitOptions(draft, types);

    expect(options.unitCosts).toEqual({ infantry: 10, custom: 10 });
    expect(options.teamUnitLimits[Team.RED]).toEqual({ general: 1 });
  });

  it("survives the trip to the server and back", () => {
    const draft = createUnitLimitsDraft({
      unitLimitMode: "shop",
      teamUnitLimits: { [Team.RED]: { infantry: null, general: 2 }, [Team.BLUE]: [] },
      teamUnitPoints: { [Team.RED]: 120, [Team.BLUE]: 0 },
      unitCosts: { infantry: 7 },
    });

    expect(toUnitLimitOptions(draft, types)).toEqual({
      unitLimitMode: "shop",
      teamUnitLimits: { [Team.RED]: { infantry: 0, general: 2 }, [Team.BLUE]: { general: 1 } },
      teamUnitPoints: { [Team.RED]: 120, [Team.BLUE]: 0 },
      unitCosts: { infantry: 7 },
    });
  });
});
