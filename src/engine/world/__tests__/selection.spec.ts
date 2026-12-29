import { beforeAll, describe, expect, it } from "vitest";
import { selectionstate } from "@/engine/world/selection";
import { playbackclock } from "@/engine/world/playbackClock";
import { RULER_HEARTBEAT_MS, RULER_TTL_MS } from "@/engine/world/ruler";
import { getPlayerColor, OWN_PLAYER_COLOR } from "@/game/playerColor";
import { Team } from "@/enums/teamKeys";

const A = { x: 0, y: 0 };
const B = { x: 30, y: 40 };
const C = { x: 60, y: 80 };
const unit = (id: string) => ({ id, team: Team.RED });

beforeAll(() => {
  window.PLAYER = { ...window.PLAYER, name: "me", team: Team.RED };
});

describe("selection sync", () => {
  it("sends changes once, repeats a held selection and says when it is dropped", () => {
    const local = new selectionstate();
    expect(local.takeOutgoing([], 0, [], 10_000)).toBeNull();
    expect(local.takeOutgoing([unit("1")], 0, [], 10_150)).toEqual({ units: { red: ["1"] }, frame: null });
    expect(local.takeOutgoing([unit("1")], 0, [], 10_300)).toBeNull();
    expect(local.takeOutgoing([unit("1")], 0, [], 10_150 + RULER_HEARTBEAT_MS)).not.toBeNull();
    expect(local.takeOutgoing([], 0, [], 16_000)).toEqual({ units: {}, frame: null });
    expect(local.takeOutgoing([], 0, [], 60_000)).toBeNull();
  });

  it("replays the frame with the cursor and selects the units when it ends", () => {
    const local = new selectionstate();
    const clock = new playbackclock();
    const remote = new selectionstate(clock);
    const send = (selected: string[], start: number, path: { t: number; pos: typeof A }[]) => {
      const packet = local.takeOutgoing(selected.map(unit), start, path, start + 150);
      if (packet) {
        const timeline = { id: "p", startedAt: start, sentAt: start + 150 };
        remote.applyRemote({ ...packet, name: "p", timeline }, start + 200);
      }
    };
    const at = (time: number) => {
      const [shown] = remote.list(time - clock.timeOf("p", 0));
      return { ids: [...shown!.unitIds], to: shown!.frame?.to };
    };

    local.setFrame(A, B, 50);
    send([], 0, [{ t: 0, pos: A }, { t: 100, pos: B }]);
    expect(at(40).to).toBeUndefined();
    expect(at(100).to).toEqual(B);

    local.setFrame(A, C, 200);
    local.endFrame(250);
    send(["1"], 150, [{ t: 0, pos: B }, { t: 50, pos: C }]);
    expect(at(149)).toEqual({ ids: [], to: B });
    expect(at(249)).toEqual({ ids: [], to: C });
    expect(at(250).to).toBeUndefined();
    expect(at(300).ids).toEqual(["1"]);

    expect(remote.list(350 + RULER_TTL_MS)).toEqual([]);
  });

  it("hides the frame as soon as the server cuts it", () => {
    const remote = new selectionstate();
    const packet = (startedAt: number, frame: { from: typeof A; to: typeof A; path: [] } | null) =>
      ({ name: "umpire", units: {}, frame, timeline: { id: "u", startedAt, sentAt: startedAt + 150 } });
    remote.applyRemote(packet(0, { from: A, to: B, path: [] }), 150);
    expect(remote.list(200)[0]!.frame).toEqual({ from: A, to: B });
    remote.applyRemote(packet(150, null), 300);
    expect(remote.list(345)[0]!.frame).toBeNull();
  });
});

describe("player colors", () => {
  it("keeps green for the current player and gives the others different colors", () => {
    const names = Array.from({ length: 10 }, (_, i) => `player ${i}`);
    const colors = names.map(getPlayerColor);
    expect(getPlayerColor("me")).toBe(OWN_PLAYER_COLOR);
    expect(new Set(colors).size).toBe(10);
    expect(colors).not.toContain(OWN_PLAYER_COLOR);
    expect(names.map(getPlayerColor)).toEqual(colors);
  });
});
