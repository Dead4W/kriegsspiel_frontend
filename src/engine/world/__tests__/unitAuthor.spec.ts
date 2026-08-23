import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { unitType } from "@/engine/units/types";
import { world } from "@/engine/world/world";

beforeEach(() => {
  window.PLAYER = { name: "red", team: Team.RED };
  window.ROOM_WORLD = new world({
    imageUrl: "",
    heightMapUrl: "",
    width: 64,
    height: 64,
    metersPerPixel: 1,
  });
});

describe("unit authorship", () => {
  it("keeps the creator when a later packet omits roomMapUserId", () => {
    const unit = window.ROOM_WORLD.units.upsert({
      id: "red-line",
      type: unitType.GENERAL,
      team: Team.RED,
      pos: { x: 1, y: 1 },
      roomMapUserId: 3,
    }, "remote");

    window.ROOM_WORLD.units.upsert({
      id: "red-line",
      type: unitType.GENERAL,
      team: Team.RED,
      pos: { x: 9, y: 9 },
    }, "remote");

    expect(unit.roomMapUserId).toBe(3);
    expect(unit.pos).toEqual({ x: 9, y: 9 });
  });
})
