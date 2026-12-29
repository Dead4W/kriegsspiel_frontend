import "@/engine";
import { reactive, isProxy } from "vue";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { unitType, type unitstate } from "@/engine/units/types";
import { world } from "@/engine/world/world";
import { emitTurnStatePackets } from "@/engine/world/turnDirectView";
import { ROOM_SETTING_KEYS } from "@/enums/roomSettingsKeys";
import type { OutMessage } from "@/api/socket";
import defaultResourcePack from "../../../../public/assets/default_resourcepack.json";

function makeRoom() {
  window.PLAYER = { name: "admin", team: Team.ADMIN } as typeof window.PLAYER;
  window.RESOURCEPACK = defaultResourcePack as unknown as typeof window.RESOURCEPACK;
  window.ROOM_SETTINGS = {
    [ROOM_SETTING_KEYS.GENERAL_VISION_UPDATE]: true,
  };
  const room = new world({
    imageUrl: "",
    heightMapUrl: "",
    width: 64,
    height: 64,
    metersPerPixel: 1,
  });
  window.ROOM_WORLD = room;
  return room;
}

describe("deferred turn packets", () => {
  beforeEach(() => {
    makeRoom();
  });

  it("stores a plain position when a unit is ingested from reactive state", () => {
    const room = window.ROOM_WORLD;
    const unit = room.units.upsert({
      id: "g1",
      type: unitType.GENERAL,
      team: Team.RED,
      pos: reactive({ x: 10, y: 10 }),
      roomMapUserId: 1,
    });

    expect(isProxy(unit.pos)).toBe(false);
    expect(unit.pos).toEqual({ x: 10, y: 10 });
  });

  it("clones deferred packets even if a unit position is a Vue proxy", () => {
    const room = window.ROOM_WORLD;
    const unit = room.units.upsert({
      id: "g1",
      type: unitType.GENERAL,
      team: Team.RED,
      pos: { x: 10, y: 10 },
      roomMapUserId: 1,
    });
    unit.pos = reactive({ x: 10, y: 10 });

    const deferred: OutMessage[] = [];
    expect(() => emitTurnStatePackets(room, undefined, deferred)).not.toThrow();
    expect(deferred.length).toBeGreaterThan(0);
    expect(deferred[0]).toMatchObject({ type: "direct_view", team: Team.RED });
  });

  it("sends fatigue for own units but not for enemies", () => {
    const room = window.ROOM_WORLD;
    const add = (id: string, type: string, team: Team.RED | Team.BLUE, x: number) =>
      room.units.upsert({ id, type, team, pos: { x, y: 10 }, fatigue: 3 } as unitstate);
    add("general", unitType.GENERAL, Team.RED, 10);
    add("own", "infantry", Team.RED, 12);
    add("enemy", "infantry", Team.BLUE, 20);

    const packets: OutMessage[] = [];
    emitTurnStatePackets(room, undefined, packets);
    const packet = packets.find((p) => p.type === "direct_view" && p.team === Team.RED);
    if (packet?.type !== "direct_view") throw new Error("no direct_view packet");
    const byId = new Map(packet.data.map(({ unit }) => [unit.id, unit]));

    expect(byId.get("own")).toMatchObject({ isDirectChain: false, fatigue: 3 });
    expect(byId.get("enemy")).toMatchObject({ isDirectChain: false });
    expect(byId.get("enemy")).not.toHaveProperty("fatigue");
  });
});
