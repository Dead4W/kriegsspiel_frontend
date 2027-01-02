import type {OverlayItem} from "@/engine/types/overlayTypes.ts";

/**
 * Временные подсказки локального игрока. У каждого владельца свой канал, чтобы
 * один инструмент не стирал подсказки другого. Порядок каналов = порядок
 * отрисовки. То, что имеет собственное состояние и синхронизируется (рисование,
 * линейки), живёт отдельно: world.paint, world.rulers.
 */
const OVERLAY_CHANNELS = ['chat-route', 'command', 'rotation', 'selection'] as const

export type OverlayChannel = typeof OVERLAY_CHANNELS[number]

export class overlaystate {
  private channels = new Map<OverlayChannel, OverlayItem[]>()

  list(): OverlayItem[] {
    return OVERLAY_CHANNELS.flatMap((channel) => this.channels.get(channel) ?? [])
  }

  set(channel: OverlayChannel, items: OverlayItem[]) {
    this.channels.set(channel, items)
  }

  clear(channel: OverlayChannel) {
    this.channels.delete(channel)
  }

  clearAll() {
    this.channels.clear()
  }
}
