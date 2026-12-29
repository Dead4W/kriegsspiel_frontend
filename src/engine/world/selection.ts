import type {MoveFrame, vec2} from "@/engine/types.ts";
import type {RemoteSelection, SelectedUnits, SelectionPacket} from "@/engine/types/selectionTypes.ts";
import {appendPath, samplePath} from "@/engine/world/pathPlayback.ts";
import {playbackclock} from "@/engine/world/playbackClock.ts";
import {RULER_HEARTBEAT_MS, RULER_TTL_MS} from "@/engine/world/ruler.ts";

type LocalFrame = {
  from: vec2
  to: vec2
  startedAt: number
  endedAt?: number
  isStartSent: boolean
}

type RemoteState = {
  name: string
  /** Дальше — на шкале времени отправителя (packet.timeline) */
  unitChanges: { at: number; ids: Set<string> }[]
  frame: { from: vec2; path: MoveFrame[]; startedAt: number; endedAt: number } | null
  /** На шкале получателя */
  expiresAt: number
}

/**
 * Рамка и выделенные юниты других игроков. Как и линейку, сервер их не хранит:
 * владелец повторяет своё, а выделение отключившегося исчезает само.
 */
export class selectionstate {
  private frame: LocalFrame | null = null
  private isFrameDirty = false
  private sentUnitsKey = '{}'
  private lastSentAt = 0
  private remote = new Map<string, RemoteState>()

  constructor(private readonly clock = new playbackclock()) {}

  // Своё выделение

  setFrame(from: vec2, to: vec2, now = performance.now()) {
    const current = this.frame?.endedAt === undefined ? this.frame : null
    this.frame = {
      from: { ...from },
      to: { ...to },
      startedAt: current?.startedAt ?? now,
      isStartSent: current?.isStartSent ?? false,
    }
    this.isFrameDirty = true
  }

  endFrame(now = performance.now()) {
    if (!this.frame || this.frame.endedAt !== undefined) return
    this.frame.endedAt = now
    this.isFrameDirty = true
  }

  /**
   * Что пора отправить другим игрокам.
   * @param selected выделенные сейчас юниты
   * @param batchStart начало пакета, общее с кадрами курсора
   * @param cursorPath кадры курсора из того же пакета
   */
  takeOutgoing(
    selected: { id: string; team: string }[],
    batchStart: number,
    cursorPath: MoveFrame[],
    now = performance.now(),
  ): Pick<SelectionPacket, 'units' | 'frame'> | null {
    const units: SelectedUnits = {}
    for (const { id, team } of selected) (units[team as keyof SelectedUnits] ??= []).push(id)
    const unitsKey = JSON.stringify(units)

    const { frame } = this
    const isFrameChanged = this.isFrameDirty || (frame !== null && cursorPath.length > 0)
    const isHeartbeatDue = (frame !== null || selected.length > 0) && now - this.lastSentAt >= RULER_HEARTBEAT_MS
    if (!isFrameChanged && unitsKey === this.sentUnitsKey && !isHeartbeatDue) return null

    const sinceStart = (time: number) => Math.max(0, time - batchStart)
    this.sentUnitsKey = unitsKey
    this.lastSentAt = now
    this.isFrameDirty = false
    if (!frame) return { units, frame: null }

    const outgoing: SelectionPacket['frame'] = { from: frame.from, to: frame.to, path: cursorPath }
    if (!frame.isStartSent) outgoing.startedAt = sinceStart(frame.startedAt)
    if (frame.endedAt !== undefined) outgoing.endedAt = sinceStart(frame.endedAt)
    this.frame = frame.endedAt === undefined ? { ...frame, isStartSent: true } : null
    return { units, frame: outgoing }
  }

  // Чужое выделение

  applyRemote({ name, units, frame, timeline }: SelectionPacket, now = performance.now()) {
    this.clock.receive(timeline, now)
    const { id, startedAt: batchStart, sentAt } = timeline
    const time = this.clock.timeOf(id, now)
    const existing = this.remote.get(id)

    // Последнее уже показанное остаётся, пока не наступит время следующего.
    const changes = existing?.unitChanges ?? []
    const unitChanges = changes.filter((_, i) => !changes[i + 1] || changes[i + 1]!.at > time)
    unitChanges.push({ at: sentAt, ids: new Set(Object.values(units).flat()) })

    let remoteFrame = existing?.frame ?? null
    if (frame) {
      const isContinued = remoteFrame !== null && remoteFrame.endedAt === Infinity && frame.startedAt === undefined
      const frames = frame.path.length ? frame.path : [{ t: 0, pos: frame.to }]
      remoteFrame = {
        from: frame.from,
        path: appendPath(isContinued ? remoteFrame!.path : [], frames, batchStart, time),
        startedAt: isContinued ? remoteFrame!.startedAt : batchStart + (frame.startedAt ?? 0),
        endedAt: frame.endedAt === undefined ? Infinity : batchStart + frame.endedAt,
      }
    } else if (remoteFrame) {
      // Без endedAt рамка пропадает, когда судья выводит её из зоны спавна.
      remoteFrame.endedAt = Math.min(remoteFrame.endedAt, batchStart)
    }

    this.remote.set(id, { name, unitChanges, frame: remoteFrame, expiresAt: now + RULER_TTL_MS })
  }

  list(now = performance.now()): RemoteSelection[] {
    const selections: RemoteSelection[] = []
    for (const [id, { name, unitChanges, frame, expiresAt }] of this.remote) {
      if (now >= expiresAt) {
        this.remote.delete(id)
        continue
      }
      const time = this.clock.timeOf(id, now)
      const to = frame && time >= frame.startedAt && time < frame.endedAt ? samplePath(frame.path, time) : null
      selections.push({
        name,
        unitIds: unitChanges.filter(({ at }) => at <= time).pop()?.ids ?? new Set(),
        frame: to ? { from: frame!.from, to } : null,
      })
    }
    return selections
  }

  clear() {
    this.frame = null
    this.isFrameDirty = false
    this.remote.clear()
  }
}
