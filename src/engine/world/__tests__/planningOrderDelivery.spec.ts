import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { ChatMessageStatus, type ChatMessage } from "@/engine/types/chatMessage";
import {
  isInstantPlanningDelivery,
  isPlanningEraOrder,
  sealPlanningOrder,
} from "@/engine/world/planningOrderDelivery";

function makeMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "order-1",
    author: "blue general",
    author_team: Team.BLUE,
    unitIds: ["line"],
    text: "hold the wood",
    time: "1882-06-12 09:00:00",
    created_at: "2026-08-18T08:00:00.000Z",
    team: Team.BLUE,
    status: ChatMessageStatus.Sent,
    delivered: false,
    deliveryStatus: "pending",
    ...overrides,
  };
}

beforeEach(() => {
  window.ROOM_MATCH = { war_started_at: "2026-08-18T08:10:00.000Z" };
  window.ROOM_WORLD = { warStartedAt: null } as typeof window.ROOM_WORLD;
});

describe("orders written while the sides are still arranging", () => {
  it("are planning-era when they were created before the war started", () => {
    expect(isPlanningEraOrder(makeMessage())).toBe(true);
    expect(isPlanningEraOrder(makeMessage({
      created_at: "2026-08-18T08:10:00.000Z",
    }))).toBe(true);
    expect(isPlanningEraOrder(makeMessage({
      created_at: "2026-08-18T08:10:00.001Z",
    }))).toBe(false);
  });

  it("prefers the board's own war-start stamp over the room schedule", () => {
    window.ROOM_WORLD = { warStartedAt: "2026-08-18T07:50:00.000Z" } as typeof window.ROOM_WORLD;
    expect(isPlanningEraOrder(makeMessage({
      created_at: "2026-08-18T08:00:00.000Z",
    }))).toBe(false);
    expect(isPlanningEraOrder(makeMessage({
      created_at: "2026-08-18T08:00:00.000Z",
    }), { warStartedAt: "2026-08-18T08:10:00.000Z" })).toBe(true);
  });

  it("are handed over immediately after a local planning-to-war flip", () => {
    expect(isInstantPlanningDelivery(makeMessage(), {
      acceptLatePlanningOrders: true,
    })).toBe(true);
    expect(isInstantPlanningDelivery(makeMessage({
      created_at: "2026-08-18T08:11:00.000Z",
    }), { acceptLatePlanningOrders: true })).toBe(false);
  });

  it("treat a missing created_at as leftover planning only after the local flip", () => {
    const leftover = makeMessage({ created_at: undefined });
    expect(isInstantPlanningDelivery(leftover)).toBe(false);
    expect(isInstantPlanningDelivery(leftover, { acceptLatePlanningOrders: true })).toBe(true);
  });

  it("uses the war-start ingame clock when the server sends a SQL created_at", () => {
    window.ROOM_WORLD = {
      warStartedAt: "2026-08-18T08:10:00.000Z",
      warStartedIngameTime: "1882-06-12 09:00:00",
    } as typeof window.ROOM_WORLD;
    expect(isPlanningEraOrder(makeMessage({
      time: "1882-06-12 09:00:00",
      created_at: "2026-08-18 08:12:00",
    }))).toBe(true);
    expect(isPlanningEraOrder(makeMessage({
      time: "1882-06-12 09:05:00",
      created_at: "2026-08-18 08:12:00",
    }))).toBe(false);
  });

  it("parses a created_at written as a SQL datetime", () => {
    expect(isPlanningEraOrder(makeMessage({
      created_at: "2026-08-18 08:00:00",
    }), { warStartedAt: "2026-08-18 08:10:00" })).toBe(true);
    expect(isPlanningEraOrder(makeMessage({
      created_at: "2026-08-18 08:11:00",
    }), { warStartedAt: "2026-08-18 08:10:00" })).toBe(false);
  });

  it("does not reopen a courier that is already on the road", () => {
    expect(isInstantPlanningDelivery(makeMessage({
      messengerId: "rider",
      deliveryStatus: "in_transit",
    }), { acceptLatePlanningOrders: true })).toBe(false);
  });

  it("seals a pending planning order in place", () => {
    const message = makeMessage();
    expect(sealPlanningOrder(message, { time: "1882-06-12 09:00:00" })).toBe(true);
    expect(message.delivered).toBe(true);
    expect(message.deliveryStatus).toBe("delivered");
    expect(message.delivered_at).toBe("1882-06-12 09:00:00");
    expect(sealPlanningOrder(message, { time: "1882-06-12 09:01:00" })).toBe(false);
  });
});
