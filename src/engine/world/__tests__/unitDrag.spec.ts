import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { unitType } from "@/engine/units/types";
import { world } from "@/engine/world/world";
import { cursorregistry } from "@/engine/world/cursorregistry";
import { playbackclock } from "@/engine/world/playbackClock";
import { DRAG_CONFIRM_TIMEOUT_MS, unitdragstate } from "@/engine/world/unitdrag";

const BATCH = 150;
const LATENCY = 60;

beforeEach(() => {
  window.PLAYER = { ...window.PLAYER, name: "umpire", team: Team.ADMIN };
  window.ROOM_WORLD = new world({
    imageUrl: "", heightMapUrl: "", width: 5_000, height: 5_000, metersPerPixel: 1,
  });
});

const spawn = (x: number) =>
  window.ROOM_WORLD.units.upsert(
    { id: "u", type: unitType.GENERAL, team: Team.RED, pos: { x, y: 0 }, angle: 0 }, "remote",
  );

/** Один пакет: юнит едет от from до to. */
const packet = (startedAt: number, from: number, to: number) => ({
  units: [{
    id: "u", team: Team.RED, roomMapUserId: 0,
    frames: [{ t: 0, pos: { x: from, y: 0 } }, { t: 100, pos: { x: to, y: 0 } }],
  }],
  timeline: { id: "p", startedAt, sentAt: startedAt + BATCH },
});

describe("live unit drag", () => {
  it("keeps the unit under the cursor that drags it", () => {
    const unit = spawn(0);
    const { units } = window.ROOM_WORLD;
    const localCursor = new cursorregistry();
    const localDrags = new unitdragstate();
    const clock = new playbackclock();
    const remoteCursor = new cursorregistry(clock);
    const remoteDrags = new unitdragstate(clock);
    // Отправитель и получатель в одном процессе, поэтому юнит отправителя — копия.
    const dragged = Object.assign(Object.create(unit), { pos: { x: 0, y: 0 } });

    let compared = 0;
    for (let start = 0; start < 1_500; start += BATCH) {
      for (let t = start + 10; t < start + BATCH; t += 10) {
        const from = dragged.pos;
        dragged.pos = { x: t, y: 0 };
        localCursor.setCurrentPos(dragged.pos, t);
        localDrags.record(dragged, from, t);
      }
      const now = start + BATCH;
      const timeline = { id: "p", startedAt: start, sentAt: now };
      const cursor = localCursor.takeMoveFrames(start, now)!;
      remoteDrags.applyRemote({ units: localDrags.takeOutgoing(start, now), timeline }, units, now + LATENCY);
      remoteCursor.upsertRemoteCursor({ ...cursor, timeline }, now + LATENCY);
      for (let t = 0; t < BATCH; t += 10) {
        remoteDrags.sync(units, now + LATENCY + t);
        const cursorX = remoteCursor.getRemoteCursors(now + LATENCY + t)[0]!.pos.x;
        if (start === 0) continue;
        expect(Math.abs(unit.pos.x - cursorX)).toBeLessThan(1);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(100);
  });

  it("stays at the end until the server confirms it, and is not sent back", () => {
    const unit = spawn(0);
    const { units, drags } = window.ROOM_WORLD;
    units.getDirty(); // создание юнита само помечает его к отправке
    drags.applyRemote(packet(0, 0, 100), units, 200);
    drags.sync(units, 1_000);
    expect(unit.pos.x).toBe(100);
    expect(drags.confirm("u", { x: 50, y: 0 })).toBe(true);
    drags.sync(units, 1_100);
    expect(unit.pos.x).toBe(100);
    expect(units.getDirty()).toEqual([]);

    drags.confirm("u", { x: 100, y: 0 });
    drags.sync(units, 1_200);
    expect(drags.confirm("u", { x: 100, y: 0 })).toBe(false);
    expect(units.getDirty()).toEqual([]);
  });

  it("returns to the accepted place when the move is never confirmed", () => {
    const unit = spawn(7);
    const { units, drags } = window.ROOM_WORLD;
    drags.applyRemote(packet(0, 7, 100), units, 200);
    drags.sync(units, 200 + DRAG_CONFIRM_TIMEOUT_MS);
    expect(unit.pos.x).toBe(7);
  });

  it("does not pull a unit out of the hands of the current player", () => {
    const unit = spawn(0);
    const { units, drags } = window.ROOM_WORLD;
    drags.record(unit, unit.pos, 0);
    drags.applyRemote(packet(0, 0, 100), units, 200);
    drags.sync(units, 1_000);
    expect(unit.pos.x).toBe(0);
  });
});
