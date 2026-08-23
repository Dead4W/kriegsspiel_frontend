import { afterEach, describe, expect, it } from "vitest";
import type { unitstate } from "@/engine/units/types";
import { Team } from "@/enums/teamKeys";
import {
  isHeadlessClient,
  prepareIncomingUnitUpdate,
  shouldInterpolateRemoteUnitMoves,
} from "@/engine/world/remoteUnitIngest";

function unit(pos: { x: number; y: number }): unitstate {
  return {
    id: "line",
    type: "infantry",
    team: Team.BLUE,
    pos,
  };
}

const frames = [
  { t: 0, pos: { x: 10, y: 10 } },
  { t: 80, pos: { x: 400, y: 500 } },
];

afterEach(() => {
  delete window.__BOT_NODE_WINDOW__;
  delete window.__UMP_NODE_WINDOW__;
});

describe("headless remote moves", () => {
  it("treats the node umpire and player windows as headless", () => {
    expect(isHeadlessClient()).toBe(false);
    expect(shouldInterpolateRemoteUnitMoves()).toBe(true);

    window.__UMP_NODE_WINDOW__ = true;
    expect(isHeadlessClient()).toBe(true);
    expect(shouldInterpolateRemoteUnitMoves()).toBe(false);

    delete window.__UMP_NODE_WINDOW__;
    window.__BOT_NODE_WINDOW__ = true;
    expect(isHeadlessClient()).toBe(true);
  });

  it("keeps a screen on the current point so frames can walk it", () => {
    const prepared = prepareIncomingUnitUpdate(
      unit({ x: 400, y: 500 }),
      frames,
      { x: 10, y: 10 },
    );

    expect(prepared.state.pos).toEqual({ x: 10, y: 10 });
    expect(prepared.queueFrames).toEqual(frames);
  });

  it("takes the packet position on a headless client", () => {
    window.__UMP_NODE_WINDOW__ = true;

    const prepared = prepareIncomingUnitUpdate(
      unit({ x: 400, y: 500 }),
      frames,
      { x: 10, y: 10 },
    );

    expect(prepared.state.pos).toEqual({ x: 400, y: 500 });
    expect(prepared.queueFrames).toBeUndefined();
  });

  it("does not invent a start point when the unit is new", () => {
    const prepared = prepareIncomingUnitUpdate(
      unit({ x: 400, y: 500 }),
      frames,
      undefined,
    );

    expect(prepared.state.pos).toEqual({ x: 400, y: 500 });
    expect(prepared.queueFrames).toEqual(frames);
  });

  it("can start a first-seen direct-view unit on the first frame", () => {
    const prepared = prepareIncomingUnitUpdate(
      unit({ x: 400, y: 500 }),
      frames,
      undefined,
      { missingPos: frames[0]!.pos },
    );

    expect(prepared.state.pos).toEqual({ x: 10, y: 10 });
    expect(prepared.queueFrames).toEqual(frames);
  });
});
