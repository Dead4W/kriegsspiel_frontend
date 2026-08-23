import type { ChatMessage } from "@/engine/types/chatMessage.ts";
import { Team } from "@/enums/teamKeys.ts";

export function parseTimestampMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes("T") ? trimmed : trimmed.replace(" ", "T");
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

type WarStartWorld = {
  warStartedAt?: string | null;
  warStartedIngameTime?: string | null;
};

export function resolveWarStartedAt(
  roomWorld?: WarStartWorld | null,
): string | null {
  const fromWorld = roomWorld?.warStartedAt;
  if (typeof fromWorld === "string" && fromWorld.trim()) return fromWorld;
  const fromMatch = typeof window !== "undefined"
    ? window.ROOM_MATCH?.war_started_at
    : null;
  if (typeof fromMatch === "string" && fromMatch.trim()) return fromMatch;
  return null;
}

/**
 * An order written before the war clock started. Those are handed over in
 * place — no courier — whether they were sealed while still arranging or
 * reached the board only after the stage flipped.
 */
export function isPlanningEraOrder(
  message: { created_at?: string; time?: string },
  roomWorld?: WarStartWorld | null,
): boolean {
  const world = roomWorld ?? (typeof window !== "undefined" ? window.ROOM_WORLD : null);
  const warIngame = typeof world?.warStartedIngameTime === "string"
    ? world.warStartedIngameTime.trim()
    : "";
  const messageTime = typeof message.time === "string" ? message.time.trim() : "";
  if (warIngame && messageTime) return messageTime <= warIngame;

  const createdAt = parseTimestampMs(message.created_at);
  const warStartedAt = parseTimestampMs(resolveWarStartedAt(world));
  if (createdAt == null || warStartedAt == null) return false;
  return createdAt <= warStartedAt;
}

export function isOpenPlanningOrder(message: ChatMessage): boolean {
  if (message.author_team !== Team.RED && message.author_team !== Team.BLUE) {
    return false;
  }
  if (message.deliveryStatus === "failed" || message.deliveryStatus === "intercepted") {
    return false;
  }
  if (message.deliveryStatus === "in_transit") return false;
  return true;
}

/**
 * Whether this order must be handed over immediately instead of raising a
 * courier. Late packets after a local planning→war transition are included
 * when `acceptLatePlanningOrders` is set, including leftovers that never
 * received a created_at stamp.
 */
export function isInstantPlanningDelivery(
  message: ChatMessage,
  options: {
    acceptLatePlanningOrders?: boolean;
    roomWorld?: WarStartWorld | null;
  } = {},
): boolean {
  if (!isOpenPlanningOrder(message)) return false;
  if (message.messengerId) return false;
  if (isPlanningEraOrder(message, options.roomWorld)) return true;
  return Boolean(options.acceptLatePlanningOrders && !message.created_at);
}

export function sealPlanningOrder(
  message: ChatMessage,
  roomWorld: { time: string },
): boolean {
  if (!isOpenPlanningOrder(message)) return false;
  if (message.delivered || message.deliveryStatus === "delivered") return false;
  message.delivered = true;
  message.deliveryStatus = "delivered";
  message.delivered_at = message.delivered_at ?? roomWorld.time;
  return true;
}
