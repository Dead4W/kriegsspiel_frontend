import "@/engine";
import { beforeEach, describe, expect, it } from "vitest";
import { Team } from "@/enums/teamKeys";
import { RoomGameStage } from "@/enums/roomStage";
import { world } from "@/engine/world/world";
import { unitType, type unitstate } from "@/engine/units/types";
import { ChatMessageStatus, type ChatMessage } from "@/engine/types/chatMessage";
import { DeliveryCommand } from "@/engine/units/commands/deliveryCommand";
import type { BaseUnit } from "@/engine/units/baseUnit";
import defaultResourcePack from "../../../../../public/assets/default_resourcepack.json";

const GAME_TIME = "1882-06-12 09:00:00";

let instance: world;
let deliveredEvents: Array<{ messageId: string; unitIds: string[] }>;

function createUnit(overrides: Partial<unitstate>): BaseUnit {
  return instance.units.upsert({
    team: Team.RED,
    pos: { x: 0, y: 0 },
    ...overrides,
  } as unitstate);
}

function makeOrder(unitIds: string[]): ChatMessage {
  return {
    id: "order-1",
    author: "red general",
    author_team: Team.RED,
    unitIds,
    text: "advance",
    time: GAME_TIME,
    team: Team.RED,
    status: ChatMessageStatus.Sent,
    delivered: false,
    deliveryStatus: "in_transit",
  };
}

function startDelivery(targets: string[]): DeliveryCommand {
  return new DeliveryCommand({
    targets,
    messageId: "order-1",
    messengerId: "courier",
    sourceUnitId: "general",
    deliveryStatus: "in_transit",
  });
}

beforeEach(() => {
  window.ROOM_PARAMS = {};
  window.ROOM_SETTINGS = {} as unknown as typeof window.ROOM_SETTINGS;
  window.CLIENT_SETTINGS = {};
  window.PLAYER = { name: "red", team: Team.RED };
  window.RESOURCEPACK = defaultResourcePack as unknown as typeof window.RESOURCEPACK;

  instance = new world({
    imageUrl: "",
    heightMapUrl: "",
    width: 4000,
    height: 400,
    metersPerPixel: 1,
  });
  instance.stage = RoomGameStage.WAR;
  instance.time = GAME_TIME;
  window.ROOM_WORLD = instance as unknown as typeof window.ROOM_WORLD;

  deliveredEvents = [];
  instance.events.on("message_delivered", (payload: { messageId: string; unitIds: string[] }) => {
    deliveredEvents.push({
      messageId: payload.messageId,
      unitIds: [...payload.unitIds],
    });
  });

  createUnit({ id: "general", type: unitType.GENERAL, pos: { x: 0, y: 200 } });
});

describe("handing an order to clustered recipients", () => {
  it("gives the same order to every pending target within 500m once the courier has arrived", () => {
    instance.addMessage(makeOrder(["near", "cluster", "far"]));
    createUnit({
      id: "courier",
      type: unitType.MESSENGER,
      pos: { x: 0, y: 0 },
      messagesLinked: [{ id: "order-1", time: GAME_TIME }],
    });
    const near = createUnit({ id: "near", type: "infantry", pos: { x: 40, y: 0 } });
    const cluster = createUnit({ id: "cluster", type: "infantry", pos: { x: 80, y: 0 } });
    const far = createUnit({ id: "far", type: "infantry", pos: { x: 600, y: 0 } });

    startDelivery(["near", "cluster", "far"]).update(instance.units.get("courier")!, 1);

    expect(near.messages.map((message) => message.id)).toEqual(["order-1"]);
    expect(cluster.messages.map((message) => message.id)).toEqual(["order-1"]);
    expect(far.messages).toEqual([]);
    expect(deliveredEvents).toEqual([{
      messageId: "order-1",
      unitIds: ["near", "cluster"],
    }]);
  });

  it("does not hand the order over from outside the collision*2 approach", () => {
    instance.addMessage(makeOrder(["line"]));
    createUnit({
      id: "courier",
      type: unitType.MESSENGER,
      pos: { x: 0, y: 0 },
      messagesLinked: [{ id: "order-1", time: GAME_TIME }],
    });
    const line = createUnit({
      id: "line",
      type: "infantry",
      pos: { x: DeliveryCommand.DELIVERY_RANGE_METERS + 1, y: 0 },
    });

    startDelivery(["line"]).update(instance.units.get("courier")!, 1);

    expect(line.messages).toEqual([]);
    expect(deliveredEvents).toEqual([]);
  });

  it("leaves a recipient just outside the 500m batch for a later stop", () => {
    instance.addMessage(makeOrder(["near", "justOutside"]));
    createUnit({
      id: "courier",
      type: unitType.MESSENGER,
      pos: { x: 0, y: 0 },
      messagesLinked: [{ id: "order-1", time: GAME_TIME }],
    });
    const near = createUnit({ id: "near", type: "infantry", pos: { x: 40, y: 0 } });
    const justOutside = createUnit({
      id: "justOutside",
      type: "infantry",
      pos: { x: DeliveryCommand.DELIVERY_BATCH_RADIUS_METERS + 1, y: 0 },
    });

    startDelivery(["near", "justOutside"]).update(instance.units.get("courier")!, 1);

    expect(near.messages.map((message) => message.id)).toEqual(["order-1"]);
    expect(justOutside.messages).toEqual([]);
    expect(deliveredEvents[0]?.unitIds).toEqual(["near"]);
  });
});
