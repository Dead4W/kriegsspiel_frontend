import { describe, expect, it } from "vitest";
import { RULER_GLIDE_MS, RULER_HEARTBEAT_MS, RULER_TTL_MS, rulerstate } from "@/engine/world/ruler";
import { overlaystate } from "@/engine/world/overlay";
import { buildRulerShapes } from "@/engine/2d/render/rulerlayer";

const A = { x: 0, y: 0 };
const B = { x: 30, y: 40 };
const C = { x: 30, y: 140 };

describe("ruler sync", () => {
  it("sends only the latest state, then repeats it as a heartbeat", () => {
    const rulers = new rulerstate();
    rulers.setLocal([A], B);
    rulers.setLocal([A, B], C);

    const sent = rulers.takeOutgoing(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ points: [A, B], preview: C });
    expect(rulers.takeOutgoing(RULER_HEARTBEAT_MS - 1)).toEqual([]);
    expect(rulers.takeOutgoing(RULER_HEARTBEAT_MS)).toEqual(sent);
  });

  it("recalls a sent ruler, but not one nobody has seen", () => {
    const rulers = new rulerstate();
    rulers.setLocal([A], null);
    rulers.clearLocal();
    expect(rulers.takeOutgoing(0)).toEqual([]);

    rulers.setLocal([A], null);
    const [sent] = rulers.takeOutgoing(0);
    rulers.clearLocal();
    expect(rulers.takeOutgoing(1)).toMatchObject([{ id: sent!.id, points: [], preview: null }]);
    expect(rulers.takeOutgoing(RULER_HEARTBEAT_MS * 2)).toEqual([]);
  });

  it("recalls the shared ruler from players when sharing is switched off", () => {
    const rulers = new rulerstate();
    rulers.setLocal([A], null, true);
    const [shared] = rulers.takeOutgoing(0);
    rulers.setLocal([A], null, false);

    const [recall, own] = rulers.takeOutgoing(1);
    expect(recall).toMatchObject({ id: shared!.id, points: [], sharedForPlayers: true });
    expect(own!.id).not.toBe(shared!.id);
    expect(own!.sharedForPlayers).toBeUndefined();
  });

  it("shows several remote rulers, glides their ends and removes them", () => {
    const rulers = new rulerstate();
    rulers.applyRemote({ id: "1", points: [A], preview: B }, 0);
    rulers.applyRemote({ id: "2", points: [B], preview: null }, 0);

    expect(rulers.list(RULER_GLIDE_MS / 2)[0]!.preview).toEqual({ x: 15, y: 20 });
    expect(rulers.list(RULER_GLIDE_MS)[0]!.preview).toEqual(B);

    rulers.applyRemote({ id: "1", points: [], preview: null }, RULER_GLIDE_MS);
    expect(rulers.list(RULER_GLIDE_MS).map((r) => r.id)).toEqual(["2"]);
    expect(rulers.list(RULER_TTL_MS + 1)).toEqual([]);
  });

  it("labels segments with the accumulated distance", () => {
    const shapes = buildRulerShapes({ id: "1", points: [A, B], preview: C }, 2);
    expect(shapes.flatMap((s) => (s.type === "text" ? [s.text] : []))).toEqual(["100 M", "300 M"]);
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
