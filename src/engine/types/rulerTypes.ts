import type {vec2} from "@/engine/types.ts";

export type Ruler = {
  /** Меняется при каждом новом измерении; по нему же линейка удаляется */
  id: string
  /** Зафиксированные точки в мировых координатах. Пустой список = линейка убрана */
  points: vec2[]
  /** Незафиксированный конец, который следует за курсором */
  preview: vec2 | null
  /** Линейка судьи видна игрокам (аналог PaintStroke.sharedForPlayers) */
  sharedForPlayers?: boolean
}
