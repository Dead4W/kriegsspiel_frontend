import type {MoveFrame, vec2} from "@/engine/types.ts";
import type {UnitDrag, UnitDragPacket} from "@/engine/types/unitDragTypes.ts";
import type {BaseUnit} from "@/engine/units/baseUnit.ts";
import type {unitregistry} from "@/engine/world/unitregistry.ts";
import {appendPath, samplePath} from "@/engine/world/pathPlayback.ts";
import {playbackclock} from "@/engine/world/playbackClock.ts";

const FRAME_INTERVAL_MS = 50
/** Сколько ждать обычный пакет юнита; без него сервер перемещение не принял */
export const DRAG_CONFIRM_TIMEOUT_MS = 5_000

type LocalDrag = {
  unit: BaseUnit
  /** Время абсолютное, относительным становится при отправке */
  frames: MoveFrame[]
  hasUnsampledMove: boolean
}

type RemoteDrag = {
  senderId: string
  /** На шкале времени отправителя */
  path: MoveFrame[]
  /** Последняя позиция, принятая сервером */
  confirmed: vec2
  /** На шкале получателя */
  receivedAt: number
}

const isSamePos = (a: vec2, b: vec2) => Math.hypot(a.x - b.x, a.y - b.y) < 0.01

export class unitdragstate {
  private local = new Map<string, LocalDrag>()
  /** Юниты, которые сейчас тащит сам игрок: чужое перетаскивание их не двигает */
  private heldIds = new Set<string>()
  private remote = new Map<string, RemoteDrag>()

  constructor(private readonly clock = new playbackclock()) {}

  // Своё перетаскивание

  record(unit: BaseUnit, from: vec2, now = performance.now()) {
    this.heldIds.add(unit.id)
    this.remote.delete(unit.id)
    unit.isRemotelyDragged = false

    let drag = this.local.get(unit.id)
    if (!drag) {
      // Начинаем с прежнего места: до этого момента юнит стоял.
      drag = { unit, frames: [{ t: now - FRAME_INTERVAL_MS, pos: { ...from } }], hasUnsampledMove: false }
      this.local.set(unit.id, drag)
    }
    drag.hasUnsampledMove = now - drag.frames[drag.frames.length - 1]!.t < FRAME_INTERVAL_MS
    if (!drag.hasUnsampledMove) drag.frames.push({ t: now, pos: { ...unit.pos } })
  }

  release() {
    this.heldIds.clear()
  }

  takeOutgoing(batchStart: number, now = performance.now()): UnitDrag[] {
    const outgoing = [...this.local.values()].map<UnitDrag>(({ unit, frames, hasUnsampledMove }) => {
      if (hasUnsampledMove) frames.push({ t: now, pos: { ...unit.pos } })
      return {
        id: unit.id,
        team: unit.team,
        roomMapUserId: unit.roomMapUserId,
        frames: frames.map(({ t, pos }) => ({ t: Math.max(0, t - batchStart), pos })),
      }
    })
    this.local.clear()
    return outgoing
  }

  // Чужое перетаскивание

  applyRemote({ units: drags, timeline }: UnitDragPacket, units: unitregistry, now = performance.now()) {
    this.clock.receive(timeline, now)
    const time = this.clock.timeOf(timeline.id, now)
    for (const { id, frames } of drags) {
      const unit = units.get(id)
      if (!unit || !frames.length || this.heldIds.has(id)) continue

      const existing = this.remote.get(id)
      const isContinued = existing?.senderId === timeline.id
      this.remote.set(id, {
        senderId: timeline.id,
        path: appendPath(isContinued ? existing.path : [], frames, timeline.startedAt, time),
        confirmed: existing?.confirmed ?? { ...unit.pos },
        receivedAt: now,
      })
      unit.isRemotelyDragged = true
      unit.dropRemoteMoveFrames()
    }
  }

  /**
   * Пришёл обычный пакет юнита.
   * @returns true, если юнит уже едет по перетаскиванию и двигать его пакетом не нужно
   */
  confirm(id: string, pos: vec2): boolean {
    const drag = this.remote.get(id)
    if (!drag) return false
    drag.confirmed = { ...pos }
    return true
  }

  /** Двигает чужие перетаскиваемые юниты; вызывается каждый кадр. */
  sync(units: unitregistry, now = performance.now()) {
    for (const [id, { senderId, path, confirmed, receivedAt }] of this.remote) {
      const unit = units.get(id)
      if (!unit) {
        this.remote.delete(id)
        continue
      }

      const time = this.clock.timeOf(senderId, now)
      const last = path[path.length - 1]!
      const isFinished = time >= last.t
        && (isSamePos(last.pos, confirmed) || now - receivedAt >= DRAG_CONFIRM_TIMEOUT_MS)
      if (isFinished) {
        unit.pos = { ...confirmed }
        unit.isRemotelyDragged = false
        units.markTransformSynced(unit)
        this.remote.delete(id)
      } else if (time >= path[0]!.t) {
        unit.pos = { ...samplePath(path, time)! }
      }
    }
  }

  clear() {
    this.local.clear()
    this.heldIds.clear()
    this.remote.clear()
  }
}
