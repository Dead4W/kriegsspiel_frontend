import "@/engine";
import { describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import { ChatMessageStatus, type ChatMessage } from "@/engine/types/chatMessage";
import { world } from "@/engine/world/world";

function makeMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "order-1",
    author: "red general",
    author_team: Team.RED,
    unitIds: ["line"],
    text: "advance",
    time: "1882-06-12 09:00:00",
    team: Team.RED,
    status: ChatMessageStatus.Sent,
    delivered: false,
    deliveryStatus: "pending",
    ...overrides,
  };
}

describe("writing an order during planning", () => {
  it("hands the order over immediately and does not leave it pending", () => {
    const room = new world({
      imageUrl: "",
      heightMapUrl: "",
      width: 64,
      height: 64,
      metersPerPixel: 1,
    });
    window.ROOM_WORLD = room;
    const api: Array<{ type?: string }> = [];
    room.events.on("api", (payload: { type?: string }) => api.push(payload));

    room.addMessage(makeMessage());

    const message = room.messages.get("order-1");
    expect(message?.delivered).toBe(true);
    expect(message?.deliveryStatus).toBe("delivered");
    expect(message?.delivered_at).toBe(room.time);
    expect(api.some((payload) => payload.type === "messenger_delivery")).toBe(false);
  });
});

describe("opening the war", () => {
  it("discards courier candidates left from the arrangement", () => {
    const room = new world({
      imageUrl: "",
      heightMapUrl: "",
      width: 64,
      height: 64,
      metersPerPixel: 1,
    });
    window.ROOM_WORLD = room;
    room.stage = RoomGameStage.WAR;
    room.messages.upsert(makeMessage(), "remote");
    room.stage = RoomGameStage.PLANNING;

    room.setStage(RoomGameStage.WAR);

    expect(room.messages.getMessengerSpawnCandidates()).toEqual([]);
    expect(room.warStartedAt).toBeTruthy();
    expect(room.warStartedIngameTime).toBe(room.time);
  });
});
