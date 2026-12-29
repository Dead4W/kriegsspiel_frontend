import type {vec2} from "@/engine/types.ts";
import type {Ruler} from "@/engine/types/rulerTypes.ts";

/**
 * Сервер линейки не хранит, поэтому владелец периодически повторяет свою:
 * так её получают и те, кто подключился позже, а линейка отключившегося
 * игрока сама исчезает по RULER_TTL_MS.
 */
export const RULER_HEARTBEAT_MS = 5_000
export const RULER_TTL_MS = 15_000
/** Пакеты приходят раз в ~500 мс, между ними конец чужой линейки доезжает плавно */
export const RULER_GLIDE_MS = 500

type RemoteRuler = {
  ruler: Ruler
  glideFrom: vec2 | null
  receivedAt: number
}

export class rulerstate {
  private local: Ruler | null = null
  private localDirty = false
  private lastSentAt: number | null = null
  private removals: Ruler[] = []
  private remote = new Map<string, RemoteRuler>()

  // Своя линейка

  setLocal(points: vec2[], preview: vec2 | null, sharedForPlayers = false) {
    if (!points.length) {
      this.clearLocal()
      return
    }
    // У другой аудитории должна быть другая линейка: старую нужно убрать у
    // тех, кому она больше не видна.
    if (this.local && !!this.local.sharedForPlayers !== sharedForPlayers) this.clearLocal()

    this.local = {
      id: this.local?.id ?? crypto.randomUUID(),
      points: [...points],
      preview,
      sharedForPlayers: sharedForPlayers || undefined,
    }
    this.localDirty = true
  }

  clearLocal() {
    // Ещё не отправленную линейку никто не видел, отзывать нечего.
    if (this.local && this.lastSentAt !== null) {
      this.removals.push({ ...this.local, points: [], preview: null })
    }
    this.local = null
    this.localDirty = false
    this.lastSentAt = null
  }

  /** Что пора отправить другим игрокам. Промежуточные состояния не копятся. */
  takeOutgoing(now = performance.now()): Ruler[] {
    const outgoing = this.removals
    this.removals = []

    const isHeartbeatDue = this.lastSentAt !== null && now - this.lastSentAt >= RULER_HEARTBEAT_MS
    if (this.local && (this.localDirty || isHeartbeatDue)) {
      outgoing.push(this.local)
      this.localDirty = false
      this.lastSentAt = now
    }
    return outgoing
  }

  // Чужие линейки

  applyRemote(ruler: Ruler, now = performance.now()) {
    if (!ruler.points.length) {
      this.remote.delete(ruler.id)
      return
    }

    const previous = this.remote.get(ruler.id)
    const isSameSegment = previous?.ruler.points.length === ruler.points.length
    this.remote.set(ruler.id, {
      ruler,
      glideFrom: previous && isSameSegment
        ? this.previewAt(previous, now)
        : ruler.points[ruler.points.length - 1]!,
      receivedAt: now,
    })
  }

  private previewAt({ ruler, glideFrom, receivedAt }: RemoteRuler, now: number): vec2 | null {
    if (!ruler.preview || !glideFrom) return ruler.preview
    const progress = Math.min(1, (now - receivedAt) / RULER_GLIDE_MS)
    return {
      x: glideFrom.x + (ruler.preview.x - glideFrom.x) * progress,
      y: glideFrom.y + (ruler.preview.y - glideFrom.y) * progress,
    }
  }

  /** Все видимые линейки, своя последней (рисуется поверх). */
  list(now = performance.now()): Ruler[] {
    const rulers: Ruler[] = []
    for (const [id, remote] of this.remote) {
      if (now - remote.receivedAt > RULER_TTL_MS) {
        this.remote.delete(id)
        continue
      }
      rulers.push({ ...remote.ruler, preview: this.previewAt(remote, now) })
    }
    if (this.local) rulers.push(this.local)
    return rulers
  }

  clear() {
    this.clearLocal()
    this.remote.clear()
  }
}
