import type {MoveFrame, vec2} from "@/engine/types.ts";
import {appendPath, samplePath} from "@/engine/world/pathPlayback.ts";
import {type PacketTimeline, playbackclock} from "@/engine/world/playbackClock.ts";
import type {Team} from "@/enums/teamKeys.ts";

export type CursorObject = {
  name: string,
  team: Team,
  frames: MoveFrame[],
  lastSeen: number,
  pos: vec2
  /** Когда от начала пакета курсор судьи покинул зону спавна игрока; ставит сервер */
  hiddenAt?: number
  /** Нет у клиентов со старой версией: их пакеты играются с момента прихода */
  timeline?: PacketTimeline
}

export class cursorregistry {
  private pos: vec2 = {x: 0, y: 0};
  /** Время кадров абсолютное; относительным к началу пакета становится при отправке */
  private moveFrames: MoveFrame[] = [];
  private hasUnsampledMove = false;
  private lastSentPos: vec2 | null = null;
  /** path — на шкале времени отправителя (cursor.timeline) */
  private remoteCursors = new Map<string, { cursor: CursorObject, path: MoveFrame[], hiddenAt: number }>();

  constructor(private readonly clock = new playbackclock()) {}

  // Local cursor

  readonly CURSOR_FRAME_INTERVAL = 50 // мс

  setCurrentPos(pos: vec2, now = performance.now()) {
    this.pos = pos

    const last = this.moveFrames[this.moveFrames.length - 1]
    this.hasUnsampledMove = !!last && now - last.t < this.CURSOR_FRAME_INTERVAL
    if (!this.hasUnsampledMove) this.moveFrames.push({ t: now, pos: { ...pos } })
  }

  getCurrentPos(): vec2 {
    return this.pos
  }

  /** Траектория с начала пакета (batchStart) до now, время кадров — от batchStart. */
  takeMoveFrames(batchStart: number, now = performance.now()): CursorObject | null {
    if (this.moveFrames.length === 0) return null

    // Без последней позиции остановившийся курсор не доезжал бы до места.
    if (this.hasUnsampledMove) this.moveFrames.push({ t: now, pos: { ...this.pos } })

    const frames = this.moveFrames.map(({ t, pos }) => ({ t: Math.max(0, t - batchStart), pos }))
    const firstMoveAt = frames[0]!.t
    if (this.lastSentPos && firstMoveAt > 0) {
      // Продолжаем с места, где закончился прошлый пакет; если курсор
      // какое-то время стоял — стоим столько же.
      const moveStart = firstMoveAt - this.CURSOR_FRAME_INTERVAL
      if (moveStart > 0) frames.unshift({ t: moveStart, pos: this.lastSentPos })
      frames.unshift({ t: 0, pos: this.lastSentPos })
    }

    this.moveFrames = []
    this.hasUnsampledMove = false
    this.lastSentPos = frames[frames.length - 1]!.pos

    return {
      name: window.PLAYER.name,
      team: window.PLAYER.team,
      frames,
      lastSeen: Date.now(),
      pos: frames[0]!.pos,
    }
  }

  // Remote cursors

  upsertRemoteCursor(cursor: CursorObject, now = performance.now()) {
    const { timeline } = cursor
    if (timeline) this.clock.receive(timeline, now)

    const existing = this.remoteCursors.get(cursor.name)
    const startedAt = timeline?.startedAt ?? now
    const hiddenAt = cursor.hiddenAt === undefined ? Infinity : startedAt + cursor.hiddenAt
    if (!cursor.frames.length) {
      // Курсор весь пакет был вне зоны: важен только первый такой момент.
      if (existing) existing.hiddenAt = Math.min(existing.hiddenAt, hiddenAt)
      return
    }

    // У другого клиента того же игрока своя шкала, продолжать старую нельзя.
    // Скрытый курсор появляется на новом месте, а не едет туда от старого.
    const isContinued = !!timeline
      && existing?.cursor.timeline?.id === timeline.id
      && existing.hiddenAt === Infinity
    const path = appendPath(
      isContinued ? existing.path : [],
      cursor.frames,
      startedAt,
      this.clock.timeOf(timeline?.id, now),
    )
    this.remoteCursors.set(cursor.name, { cursor, path, hiddenAt })
  }

  getRemoteCursors(now = performance.now()): CursorObject[] {
    return [...this.remoteCursors.values()].flatMap(({ cursor, path, hiddenAt }) => {
      const time = this.clock.timeOf(cursor.timeline?.id, now)
      return time < hiddenAt ? [{ ...cursor, pos: samplePath(path, time) ?? cursor.pos }] : []
    })
  }
}
