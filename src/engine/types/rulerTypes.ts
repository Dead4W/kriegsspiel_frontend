import type {MoveFrame, vec2} from "@/engine/types.ts";

export type Ruler = {
  /** Меняется при каждом новом измерении; по нему же линейка удаляется */
  id: string
  /** Зафиксированные точки в мировых координатах, только дополняются */
  points: vec2[]
  /** Незафиксированный конец, который следует за курсором */
  preview: vec2 | null
  /** Линейка судьи видна игрокам (аналог PaintStroke.sharedForPlayers) */
  sharedForPlayers?: boolean
}

/** Линейка в сети. Все времена — мс от начала пакета, как у кадров курсора. */
export type RulerPacket = Ruler & {
  /** Траектория курсора за пакет: по ней едет незафиксированный конец */
  path: MoveFrame[]
  /** Когда были поставлены последние addedAt.length точек */
  addedAt: number[]
  /** Линейка убрана в этот момент */
  removedAt?: number
}
