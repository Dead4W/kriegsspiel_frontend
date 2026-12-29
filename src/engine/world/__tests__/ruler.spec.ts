import { beforeAll, describe, expect, it } from "vitest";
import { RULER_HEARTBEAT_MS, RULER_TTL_MS, rulerstate } from "@/engine/world/ruler";
import { cursorregistry } from "@/engine/world/cursorregistry";
import { playbackclock } from "@/engine/world/playbackClock";
import { overlaystate } from "@/engine/world/overlay";
import { buildRulerShapes } from "@/engine/2d/render/rulerlayer";
import { Team } from "@/enums/teamKeys";

const A = { x: 0, y: 0 };
const B = { x: 30, y: 40 };
const C = { x: 30, y: 140 };

beforeAll(() => {
  window.PLAYER = { ...window.PLAYER, name: "p", team: Team.RED };
});

describe("ruler sync", () => {
  it("sends the latest state once, then repeats it as a heartbeat", () => {
    const rulers = new rulerstate();
    rulers.setLocal([A], B, false, 100);
    rulers.setLocal([A, B], C, false, 200);

    expect(rulers.takeOutgoing(0, [], 500)).toMatchObject([
      { points: [A, B], preview: C, addedAt: [100, 200] },
    ]);
    expect(rulers.takeOutgoing(500, [], 1_000)).toEqual([]);
    expect(rulers.takeOutgoing(5_000, [], 500 + RULER_HEARTBEAT_MS)).toMatchObject([
      { points: [A, B], addedAt: [] },
    ]);
  });

  it("recalls a sent ruler, but not one nobody has seen", () => {
    const rulers = new rulerstate();
    rulers.setLocal([A], null);
    rulers.clearLocal();
    expect(rulers.takeOutgoing(0, [], 0)).toEqual([]);

    rulers.setLocal([A], null, false, 0);
    const [sent] = rulers.takeOutgoing(0, [], 500);
    rulers.clearLocal(700);
    expect(rulers.takeOutgoing(500, [], 1_000)).toMatchObject([{ id: sent!.id, removedAt: 200 }]);
  });

  it("recalls the shared ruler from players when sharing is switched off", () => {
    const rulers = new rulerstate();
    rulers.setLocal([A], null, true, 0);
    const [shared] = rulers.takeOutgoing(0, [], 500);
    rulers.setLocal([A], null, false, 600);

    const [recall, own] = rulers.takeOutgoing(500, [], 1_000);
    expect(recall).toMatchObject({ id: shared!.id, removedAt: 100, sharedForPlayers: true });
    expect(own!.id).not.toBe(shared!.id);
    expect(own!.sharedForPlayers).toBeUndefined();
  });

  it("replays the ruler end exactly at the cursor, across batches", () => {
    const cursor = new cursorregistry();
    const rulers = new rulerstate();
    const clock = new playbackclock();
    const remoteCursor = new cursorregistry(clock);
    const remoteRulers = new rulerstate(clock);
    const LATENCY = 80;
    const pointerAt = (t: number) => ({ x: t, y: Math.sin(t / 100) * 200 });

    rulers.setLocal([pointerAt(0)], null, false, 0);
    let compared = 0;
    const compare = (now: number) => {
      const [ruler] = remoteRulers.list(now);
      const [remote] = remoteCursor.getRemoteCursors(now);
      if (!ruler?.points.length) return;
      expect(ruler.preview).toEqual(remote!.pos);
      compared++;
    };
    for (let batchStart = 0; batchStart < 2_000; batchStart += 500) {
      const now = batchStart + 500;
      for (let t = batchStart + 16; t < now; t += 16) {
        cursor.setCurrentPos(pointerAt(t), t);
        rulers.setLocal([pointerAt(0)], pointerAt(t), false, t);
      }
      const move = cursor.takeMoveFrames(batchStart, now)!;
      const packets = rulers.takeOutgoing(batchStart, move.frames, now);
      const timeline = { id: "p", startedAt: batchStart, sentAt: now };
      for (const packet of packets) remoteRulers.applyRemote({ ...packet, timeline }, now + LATENCY);
      remoteCursor.upsertRemoteCursor({ ...move, timeline }, now + LATENCY);
      for (let t = 0; t < 500; t += 7) compare(now + LATENCY + t);
    }
    expect(compared).toBeGreaterThan(200);
  });

  it("adds a point and removes the ruler at the replayed moment", () => {
    const rulers = new rulerstate();
    const packet = { id: "1", points: [A, B], preview: null, path: [], addedAt: [300] };
    rulers.applyRemote(packet, 1_000);
    expect(rulers.list(1_299)[0]!.points).toEqual([A]);
    expect(rulers.list(1_300)[0]!.points).toEqual([A, B]);

    rulers.applyRemote({ ...packet, points: [], removedAt: 200 }, 1_500);
    expect(rulers.list(1_699)).toHaveLength(1);
    expect(rulers.list(1_700)).toEqual([]);
  });

  it("drops a ruler whose owner went silent", () => {
    const rulers = new rulerstate();
    rulers.applyRemote({ id: "1", points: [A], preview: B, path: [], addedAt: [] }, 0);
    expect(rulers.list(RULER_TTL_MS - 1)[0]!.preview).toEqual(B);
    expect(rulers.list(RULER_TTL_MS)).toEqual([]);
  });

  it("labels segments with the accumulated distance", () => {
    const labels = (preview: typeof C) =>
      buildRulerShapes({ id: "1", points: [A, B], preview }, 2)
        .flatMap((s) => (s.type === "text" ? [s.text] : []));
    expect(labels(C)).toEqual(["100 M", "300 M"]);
    expect(labels(B)).toEqual(["100 M"]);
  });
});

describe("cursor frames", () => {
  it("holds still for the idle part of the batch and reaches the final position", () => {
    const cursor = new cursorregistry();
    cursor.setCurrentPos(A, 10);
    cursor.takeMoveFrames(0, 500);
    cursor.setCurrentPos(B, 900);
    cursor.setCurrentPos(C, 920);
    expect(cursor.takeMoveFrames(500, 1_000)!.frames).toEqual([
      { t: 0, pos: A },
      { t: 350, pos: A },
      { t: 400, pos: B },
      { t: 500, pos: C },
    ]);
    expect(cursor.takeMoveFrames(1_000, 1_500)).toBeNull();
  });
});

describe("umpire cursor outside the spawn zone", () => {
  const packet = (startedAt: number, frames: { t: number; pos: typeof A }[], hiddenAt?: number) => ({
    name: "umpire", team: Team.ADMIN, lastSeen: 0, pos: frames[0]?.pos ?? A, frames, hiddenAt,
    timeline: { id: "u", startedAt, sentAt: startedAt + 150 },
  });

  it("disappears at the moment it leaves and reappears at the new place", () => {
    const clock = new playbackclock();
    const cursor = new cursorregistry(clock);
    const shownAt = (time: number) =>
      cursor.getRemoteCursors(time + (0 - clock.timeOf("u", 0))).map((c) => c.pos);

    cursor.upsertRemoteCursor(packet(0, [{ t: 0, pos: A }, { t: 50, pos: B }], 100), 150);
    expect(shownAt(99)).toEqual([B]);
    expect(shownAt(100)).toEqual([]);

    cursor.upsertRemoteCursor(packet(150, [], 0), 300);
    expect(shownAt(120)).toEqual([]);

    cursor.upsertRemoteCursor(packet(300, [{ t: 0, pos: C }]), 450);
    expect(shownAt(300)).toEqual([C]);
  });

  it("does not show a cursor that has never been inside", () => {
    const cursor = new cursorregistry();
    cursor.upsertRemoteCursor(packet(0, [], 0), 150);
    expect(cursor.getRemoteCursors(200)).toEqual([]);
  });
});

describe("overlay channels", () => {
  it("clears one owner without touching the others", () => {
    const overlay = new overlaystate();
    const line = { type: "line", from: A, to: B } as const;
    overlay.set("command", [line]);
    overlay.set("selection", [{ type: "rect", from: A, to: B }]);
    overlay.clear("selection");
    expect(overlay.list()).toEqual([line]);
  });
});
