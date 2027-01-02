import "@/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import { emitter } from "@/engine/events";
import { bindUnitInteraction } from "@/engine/2d/input/pointerUnit";
import { setFormationDraft } from "@/engine/2d/input/formationDraft";
import { onUnitCommandRequest, type UnitCommandRequest } from "@/engine/2d/input/unitCommandBus";

let unbind: () => void;
let offRequests: () => void;
let requests: UnitCommandRequest[];
let canvas: HTMLCanvasElement;
let units: any[];

function pointer(type: string, x: number, y: number) {
  canvas.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0 }));
  vi.advanceTimersByTime(20);
}

beforeEach(() => {
  vi.useFakeTimers();
  canvas = document.createElement("canvas");
  canvas.setPointerCapture = () => {};
  canvas.releasePointerCapture = () => {};
  requests = [];
  units = [0, 100].map((x) => ({
    id: `u${x}`, pos: { x, y: 0 }, futurePos: null, angle: 0, type: "infantry", team: Team.RED,
    directView: true, selected: true, futureSelected: false,
    isFutureSelected: () => false, getCommands: () => [], setCommands: vi.fn(),
  }));
  window.PLAYER = { name: "red", team: Team.RED };
  window.INPUT = {} as any;
  window.CLIENT_SETTINGS = {} as any;
  const bus = new emitter<any>();
  const overlay = new Map();
  window.ROOM_WORLD = {
    stage: RoomGameStage.WAR,
    hasObjectNavMeshMap: () => true,
    map: { metersPerPixel: 2, width: 1000, height: 1000 },
    camera: { zoom: 1, screenToWorld: (p: any) => ({ ...p }) },
    events: bus,
    overlay: { set: (k: string, v: unknown) => overlay.set(k, v), clear: (k: string) => overlay.delete(k) },
    selections: { endFrame: () => {} },
    drags: { release: () => {} },
    units: {
      list: () => units,
      getSelected: () => units.filter((u) => u.selected),
      pickAt: (pos: any, radius: number, future?: boolean) =>
        future ? null : units.find((u) => Math.hypot(u.pos.x - pos.x, u.pos.y - pos.y) <= radius) ?? null,
      clearSelection: () => {},
    },
  } as any;
  offRequests = onUnitCommandRequest((request) => requests.push(request));
  unbind = bindUnitInteraction(canvas, window.ROOM_WORLD);
});

afterEach(() => {
  unbind();
  offRequests();
  setFormationDraft(null);
  vi.useRealTimers();
});

describe("formation drag", () => {
  it("only ever moves the one target, however long the drag is", () => {
    pointer("pointerdown", 0, 0);
    for (const y of [50, 100, 200, 400]) pointer("pointermove", 0, y);
    pointer("pointerup", 0, 400);

    const moves = requests.map((request) => (request as any).move);
    expect(moves).toHaveLength(5);
    expect(moves.every((move) => move.append === false && !move.autoConfirm)).toBe(true);
    expect(moves.at(-1).pos).toEqual({ x: 50, y: 400 });
    expect(units[0].setCommands).not.toHaveBeenCalled();
  });

  it("treats a press without movement as a click", () => {
    pointer("pointerdown", 0, 0);
    pointer("pointerup", 1, 1);
    expect(requests).toEqual([]);
  });

  it("drags the ghosts of an unconfirmed order", () => {
    setFormationDraft({ center: { x: 300, y: 300 }, rotation: 0, ghosts: [{ x: 250, y: 300 }, { x: 350, y: 300 }] });
    pointer("pointerdown", 250, 300);
    pointer("pointermove", 260, 320);
    expect((requests.at(-1) as any).move.pos).toEqual({ x: 310, y: 320 });
  });

  it("turns the formation by the knob above it", () => {
    // Reach 50 plus a gap of 50 above the centre.
    pointer("pointermove", 50, -100);
    window.ROOM_WORLD.events.emit("changed", { reason: "select" });
    expect(canvas.style.cursor).toBe("grab");
    pointer("pointerdown", 50, -100);
    expect(canvas.style.cursor).toBe("grabbing");
    pointer("pointermove", 150, 0);
    expect((requests.at(-1) as any).rotateFormationBy).toBeCloseTo(Math.PI / 2);
    pointer("pointerup", 150, 0);
    expect(canvas.style.cursor).toBe("default");
  });
});
