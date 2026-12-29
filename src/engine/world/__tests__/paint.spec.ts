import { describe, expect, it } from "vitest";
import { paintstate } from "@/engine/world/paint";
import { groupStrokesByBoard } from "@/engine/world/paintBoards";
import { Team } from "@/enums/teamKeys";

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

describe("paint boards", () => {
  const on = (id: string, board?: string, mode?: "erase") => ({ ...stroke(id), board, mode });
  const ids = (strokes: ReturnType<typeof on>[], viewer: Team) =>
    groupStrokesByBoard(strokes, viewer).map((board) => board.map((s) => s.id));

  it("lets a copied eraser wipe only its own board, and the viewer's one everything before it", () => {
    const strokes = [
      on("umpire", "admin"),
      on("red", "red:1"),
      on("red-erase", "red:1", "erase"),
      on("own-erase", undefined, "erase"),
      on("blue", "blue:2"),
    ];
    expect(ids(strokes, Team.ADMIN)).toEqual([
      ["umpire", "own-erase"],
      ["red", "red-erase", "own-erase"],
      ["blue"],
    ]);
  });

  it("keeps the umpire's shared paint apart from the player's", () => {
    const strokes = [on("mine", "red"), on("shared-erase", "admin", "erase")];
    expect(ids(strokes, Team.RED)).toEqual([["mine"], ["shared-erase"]]);
  });
});
