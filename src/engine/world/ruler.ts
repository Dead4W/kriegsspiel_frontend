import type {MoveFrame, vec2} from "@/engine/types.ts";
import type {Ruler, RulerPacket} from "@/engine/types/rulerTypes.ts";
import {samplePath} from "@/engine/world/pathPlayback.ts";

/**
 * Сервер линейки не хранит, поэтому владелец периодически повторяет свою:
 * так её получают и те, кто подключился позже, а линейка отключившегося
 * игрока сама исчезает по RULER_TTL_MS.
 */
export const RULER_HEARTBEAT_MS = 5_000
export const RULER_TTL_MS = 15_000

type RemoteRuler = {
  packet: RulerPacket
  receivedAt: number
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
    if (packet.removedAt !== undefined) {
      const existing = this.remote.get(packet.id)
      if (existing) existing.expiresAt = now + packet.removedAt
      return
    }
    this.remote.set(packet.id, { packet, receivedAt: now, expiresAt: now + RULER_TTL_MS })
  }

  private remoteAt({ packet, receivedAt }: RemoteRuler, now: number): Ruler {
    const elapsed = now - receivedAt
    const notYetAdded = packet.addedAt.filter((t) => t > elapsed).length
    return {
      id: packet.id,
      points: packet.points.slice(0, packet.points.length - notYetAdded),
      preview: samplePath(packet.path, elapsed) ?? packet.preview,
    }
  }

  /** Все видимые линейки, своя последней (рисуется поверх). */
  list(now = performance.now()): Ruler[] {
    const rulers: Ruler[] = []
    for (const [id, remote] of this.remote) {
      if (now >= remote.expiresAt) {
        this.remote.delete(id)
        continue
      }
      rulers.push(this.remoteAt(remote, now))
    }
    if (this.local) rulers.push(this.local)
    return rulers
  }

  clear() {
    this.clearLocal()
    this.remote.clear()
  }
}
