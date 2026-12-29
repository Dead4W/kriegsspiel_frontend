import type {MoveFrame} from "@/engine/types.ts";
import type {PacketTimeline} from "@/engine/world/playbackClock.ts";

export type UnitDrag = {
  id: string
  /** По стороне и автору сервер решает, кому можно видеть юнита */
  team: string
  roomMapUserId: number
  /** Время — мс от начала пакета, как у кадров курсора */
  frames: MoveFrame[]
}

/**
 * Перетаскивание юнитов в реальном времени. Только для показа: сервер ничего
 * не сохраняет, итоговая позиция приходит обычным пакетом юнита.
 */
export type UnitDragPacket = {
  units: UnitDrag[]
  timeline: PacketTimeline
}
