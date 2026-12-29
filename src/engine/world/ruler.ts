import type {MoveFrame, vec2} from "@/engine/types.ts";
import type {Ruler, RulerPacket} from "@/engine/types/rulerTypes.ts";
import {appendPath, samplePath} from "@/engine/world/pathPlayback.ts";
import {playbackclock} from "@/engine/world/playbackClock.ts";

/**
 * Сервер линейки не хранит, поэтому владелец периодически повторяет свою:
 * так её получают и те, кто подключился позже, а линейка отключившегося
 * игрока сама исчезает по RULER_TTL_MS.
 */
export const RULER_HEARTBEAT_MS = 5_000
export const RULER_TTL_MS = 15_000

type RemoteRuler = {
  packet: RulerPacket
  /** Дальше — на шкале времени отправителя (packet.timeline) */
  path: MoveFrame[]
  /** Когда поставлена каждая из точек packet.points */
  pointTimes: number[]
  removedAt: number
  /** На шкале получателя */
  expiresAt: number
}

export class rulerstate {
  private local: Ruler | null = null
  private localDirty = false
  private lastSentAt: number | null = null
  /** Абсолютное время постановки ещё не отправленных точек */
  private unsentPointTimes: number[] = []
  private removals: { ruler: Ruler; at: number }[] = []
  private remote = new Map<string, RemoteRuler>()

  constructor(private readonly clock = new playbackclock()) {}

  // Своя линейка

  setLocal(points: vec2[], preview: vec2 | null, sharedForPlayers = false, now = performance.now()) {
    if (!points.length) {
      this.clearLocal(now)
      return
    }
    // У другой аудитории должна быть другая линейка: старую нужно убрать у
    // тех, кому она больше не видна.
    if (this.local && !!this.local.sharedForPlayers !== sharedForPlayers) this.clearLocal(now)

    for (let i = this.local?.points.length ?? 0; i < points.length; i++) this.unsentPointTimes.push(now)
    this.local = {
      id: this.local?.id ?? crypto.randomUUID(),
      points: [...points],
      preview,
      sharedForPlayers: sharedForPlayers || undefined,
    }
    this.localDirty = true
  }

  clearLocal(now = performance.now()) {
    // Ещё не отправленную линейку никто не видел, отзывать нечего.
    if (this.local && this.lastSentAt !== null) this.removals.push({ ruler: this.local, at: now })
    this.local = null
    this.localDirty = false
    this.lastSentAt = null
    this.unsentPointTimes = []
  }

  /**
   * Что пора отправить другим игрокам.
   * @param batchStart начало пакета, общее с кадрами курсора
   * @param cursorPath кадры курсора из того же пакета
   */
  takeOutgoing(batchStart: number, cursorPath: MoveFrame[], now = performance.now()): RulerPacket[] {
    const sinceStart = (time: number) => Math.max(0, time - batchStart)

    const outgoing = this.removals.map<RulerPacket>(({ ruler, at }) => ({
      ...ruler,
      points: [],
      preview: null,
      path: [],
      addedAt: [],
      removedAt: sinceStart(at),
    }))
    this.removals = []

    if (!this.local) return outgoing
    const isMoving = this.local.preview !== null && cursorPath.length > 0
    const isHeartbeatDue = this.lastSentAt !== null && now - this.lastSentAt >= RULER_HEARTBEAT_MS
    if (this.localDirty || isMoving || isHeartbeatDue) {
      outgoing.push({
        ...this.local,
        path: cursorPath,
        addedAt: this.unsentPointTimes.map(sinceStart),
      })
      this.unsentPointTimes = []
      this.localDirty = false
      this.lastSentAt = now
    }
    return outgoing
  }

  // Чужие линейки

  applyRemote(packet: RulerPacket, now = performance.now()) {
    const { timeline } = packet
    if (timeline) this.clock.receive(timeline, now)
    const startedAt = timeline?.startedAt ?? now
    const existing = this.remote.get(packet.id)

    if (packet.removedAt !== undefined) {
      if (existing) existing.removedAt = startedAt + packet.removedAt
      return
    }

    const addedAt = packet.addedAt.map((t) => startedAt + t)
    const knownTimes = existing?.pointTimes ?? []
    const pointTimes = packet.points.map((_, i) =>
      addedAt[i - (packet.points.length - addedAt.length)] ?? knownTimes[i] ?? -Infinity
    )
    // Курсор стоял: конец линейки там, где указан, а без него её незачем вести.
    const frames = packet.path.length || !packet.preview ? packet.path : [{ t: 0, pos: packet.preview }]
    const path = frames.length
      ? appendPath(existing?.path ?? [], frames, startedAt, this.clock.timeOf(timeline?.id, now))
      : []
    this.remote.set(packet.id, {
      packet, path, pointTimes, removedAt: Infinity, expiresAt: now + RULER_TTL_MS,
    })
  }

  private remoteAt({ packet, path, pointTimes }: RemoteRuler, time: number): Ruler {
    return {
      id: packet.id,
      points: packet.points.filter((_, i) => pointTimes[i]! <= time),
      preview: samplePath(path, time),
    }
  }

  /** Все видимые линейки, своя последней (рисуется поверх). */
  list(now = performance.now()): Ruler[] {
    const rulers: Ruler[] = []
    for (const [id, remote] of this.remote) {
      const time = this.clock.timeOf(remote.packet.timeline?.id, now)
      if (now >= remote.expiresAt || time >= remote.removedAt) {
        this.remote.delete(id)
        continue
      }
      rulers.push(this.remoteAt(remote, time))
    }
    if (this.local) rulers.push(this.local)
    return rulers
  }

  clear() {
    this.clearLocal()
    this.remote.clear()
  }
}
