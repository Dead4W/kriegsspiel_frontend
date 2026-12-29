import type {MoveFrame, vec2} from "@/engine/types.ts";
import type {PacketTimeline} from "@/engine/world/playbackClock.ts";
import type {Team} from "@/enums/teamKeys.ts";

/** Выделенные юниты по сторонам: игроку сервер отдаёт от судьи только его юнитов */
export type SelectedUnits = Partial<Record<Team, string[]>>

/** Выделение в сети. Все времена — мс от начала пакета, как у кадров курсора. */
export type SelectionPacket = {
  /** Имя ставит сервер */
  name: string
  /** Выделенные на конец пакета */
  units: SelectedUnits
  /** Рамка выделения; угол to следует за курсором по path */
  frame: {
    from: vec2
    to: vec2
    path: MoveFrame[]
    /** Есть только в первом пакете рамки */
    startedAt?: number
    /** Есть только в последнем */
    endedAt?: number
  } | null
  timeline: PacketTimeline
}

export type RemoteSelection = {
  name: string
  unitIds: Set<string>
  frame: { from: vec2; to: vec2 } | null
}
