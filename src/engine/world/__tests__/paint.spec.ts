import { describe, expect, it } from "vitest";
import { paintstate } from "@/engine/world/paint";

const stroke = (id: string, ownerId = "me") => ({
  id, ownerId, points: [0, 0, 1, 1], pointTimes: [0, 1], color: "#000", width: 1,
});

describe("paint undo", () => {
  it("removes every synced segment of the last stroke and nothing else", () => {
    const paint = new paintstate();
    paint.add(stroke("first"));
    const firstSegments = paint.getDirty();

    const second = stroke("second");
    paint.add(second);
    const sent = paint.getDirty();
    second.points.push(2, 2);
    second.pointTimes.push(2);
    paint.markDirty("second");
    sent.push(...paint.getDirty());
    paint.add(stroke("other", "someone"), "remote");
    expect(sent).toHaveLength(2);

    const removedIds = paint.undoByOwner("me").map((s) => s.id);
    expect(removedIds).toEqual(expect.arrayContaining(sent.map((s) => s.id)));
    expect(paint.list().map((s) => s.id)).toEqual(["first", firstSegments[0]!.id, "other"]);
    expect(paint.getDirty()).toEqual([]);
  });
});
