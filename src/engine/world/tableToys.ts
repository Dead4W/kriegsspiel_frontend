import type { MoveFrame, vec2 } from '../types'
import { appendPath, samplePath } from './pathPlayback'
import { playbackclock, type PacketTimeline } from './playbackClock'
import { dieRotation, type Die } from './dieRotation'
import { validMotion, type Movable, type Motion } from './deskMotion'
export type Toy = Movable | 'lamp'
export type TableAction = {
  item: Toy
  value: number
  stamp: number
  nonce: number
  motion?: Motion
  quiet?: boolean
  frames?: MoveFrame[]
  timeline?: PacketTimeline
  spinTimes?: number[]
}

export function dieSpots(pips: number) {
  const spots: Array<[number, number]> = []
  if (pips % 2) spots.push([0, 0])
  if (pips > 1) spots.push([-1, -1], [1, 1])
  if (pips > 3) spots.push([-1, 1], [1, -1])
  if (pips === 6) spots.push([-1, 0], [1, 0])
  return spots
}

type Spin = { start: number; angle: number }

function needleAngle(spins: Spin[], now: number) {
  for (let i = spins.length - 1; i >= 0; i--) {
    const spin = spins[i]!
    if (now < spin.start) continue
    const left = Math.max(0, 1 - (now - spin.start) / 1500)
    return left ? spin.angle * left ** 3 + Math.sin(left * 26) * left * (1 - left) : 0
  }
  return 0
}

export class TableToys {
  private spins: Spin[] = []
  private pendingSpins: number[] = []

  private spinAt(start: number, now: number) {
    // Пока очередной клик ждёт воспроизведения, предыдущий оборот продолжается.
    const spins = this.spins.filter((s) => s.start < start && s.start + 1500 > now)
    const angle = needleAngle(spins, start)
    const turn = Math.PI * 2
    const phase = Math.atan2(Math.sin(angle), Math.cos(angle))
    spins.push({ start, angle: phase - 3 * turn })
    this.spins = spins
  }

  private latest = new Map<Toy, TableAction>()
  private outgoing = new Map<Toy, TableAction>()
  private from = new Map<Die, ReturnType<typeof dieRotation>>()
  private started = new Map<Toy, number>()

  private lastMove = new Map<Toy, number>()
  private samples = new Map<Toy, MoveFrame[]>()
  private remote = new Map<Toy, { id: string; path: MoveFrame[]; heldFace: number }>()

  constructor(private readonly clock = new playbackclock()) {}

  beginDrag(item: Movable, origin: vec2) {
    this.samples.set(item, [{ t: performance.now(), pos: { x: origin.x, y: origin.y } }])
  }

  play(item: Toy, motion?: Motion, quiet = false) {
    const previous = this.latest.get(item)
    const value =
      item === 'lamp'
        ? Number(!previous?.value)
        : item === 'compass'
          ? 0
          : quiet
            ? (previous?.value ?? (item === 'die1' ? 5 : 3))
            : 1 + Math.floor(Math.random() * 6)
    const stamp = Math.max(Date.now(), (previous?.stamp ?? 0) + 1)
    const action = { item, value, stamp, nonce: Math.random(), motion, quiet }
    const samples = this.samples.get(item)
    if (motion && samples) {
      const t = performance.now()
      this.lastMove.set(item, t)
      const last = samples[samples.length - 1]!
      // Сохраняем паузу перед движением и не отправляем каждое событие мыши.
      if (t - last.t > 50) samples.push({ t: t - 25, pos: last.pos })
      if (t - last.t >= 25) samples.push({ t, pos: { x: motion.x, y: motion.y } })
    }
    const now = performance.now()
    if (item === 'compass' && !quiet) this.pendingSpins.push(now)
    this.apply(action, now)
    this.outgoing.set(item, action)
  }

  takeOutgoing(batchStart?: number, timeline?: PacketTimeline) {
    const actions = [...this.outgoing.values()].map((action) => {
      const samples = this.samples.get(action.item)
      if (!samples || !action.motion) return action
      const { x, y } = action.motion
      const end = { t: this.lastMove.get(action.item)!, pos: { x, y } }
      if (samples[samples.length - 1]!.t < end.t) samples.push(end)
      this.samples.set(action.item, [end])
      if (batchStart === undefined || !timeline) return action
      const frames = samples
        .slice(-80)
        .map(({ t, pos }) => ({ t: Math.max(0, t - batchStart), pos }))
      if (action.item === 'compass' && this.pendingSpins.length) {
        const spinTimes = this.pendingSpins.slice(-64).map((t) => Math.max(0, t - batchStart))
        return { ...action, frames, timeline, spinTimes }
      }
      return { ...action, frames, timeline }
    })
    this.pendingSpins = []
    this.outgoing.clear()
    return actions
  }

  apply(action: TableAction, now = performance.now()) {
    if (!action || (action.motion !== undefined && !validMotion(action.motion))) return
    const { item, value, stamp, nonce } = action
    if (
      !['lamp', 'compass', 'die1', 'die2'].includes(item) ||
      !Number.isInteger(value) ||
      (item === 'die1' || item === 'die2' ? value < 1 || value > 6 : value < 0 || value > 1) ||
      !Number.isSafeInteger(stamp) ||
      stamp < 0 ||
      stamp > Date.now() + 60000 ||
      !Number.isFinite(nonce)
    )
      return
    // Одновременные клики должны дать один итог независимо от порядка доставки.
    const prev = this.latest.get(item)
    if (prev && (prev.stamp > stamp || (prev.stamp === stamp && prev.nonce >= nonce))) return
    const { timeline, frames } = action
    const remote = this.remote.get(item)
    let start = now
    if (timeline && frames && action.motion) {
      if (
        typeof timeline.id !== 'string' ||
        !Number.isFinite(timeline.startedAt) ||
        !Number.isFinite(timeline.sentAt) ||
        !Array.isArray(frames) ||
        !frames.length ||
        frames.length > 80 ||
        !frames.every(
          (f) =>
            f &&
            Number.isFinite(f.t) &&
            f.t >= 0 &&
            f.t <= 1001 &&
            f.pos &&
            Number.isFinite(f.pos.x) &&
            Number.isFinite(f.pos.y) &&
            Math.abs(f.pos.x) <= 180 &&
            Math.abs(f.pos.y) <= 180,
        )
      )
        return
      this.clock.receive(timeline, now)
      const path = appendPath(
        remote?.id === timeline.id && prev?.quiet ? remote.path : [],
        frames,
        timeline.startedAt,
        this.clock.timeOf(timeline.id, now),
      )
      start = path[path.length - 1]!.t
      this.remote.set(item, {
        id: timeline.id,
        path,
        heldFace: prev?.value ?? (item === 'die1' ? 5 : 3),
      })
    } else this.remote.delete(item)
    if (item === 'compass') {
      const spins = action.spinTimes
      const track = this.remote.get(item)
      const offset = now - this.clock.timeOf(track?.id, now)
      if (
        track &&
        timeline &&
        Array.isArray(spins) &&
        spins.length &&
        spins.length <= 64 &&
        spins.every((t) => Number.isFinite(t) && t >= 0 && t <= 1001)
      ) {
        for (const t of spins) this.spinAt(timeline.startedAt + t + offset, now)
      } else if (!action.quiet) {
        this.spinAt(start + offset, now)
      }
    }
    if ((item === 'die1' || item === 'die2') && !action.quiet) {
      this.from.set(
        item,
        timeline
          ? dieRotation(item, prev?.value ?? (item === 'die1' ? 5 : 3), 0)
          : this.frame(now)[item].rotation,
      )
    }
    this.latest.set(item, action)
    this.started.set(item, action.quiet ? -Infinity : start)
  }

  frame(now = performance.now()) {
    const pose = (item: Movable, initial: number) => {
      const action = this.latest.get(item)
      const track = this.remote.get(item)
      const time = this.clock.timeOf(track?.id, now)
      if (track && time < track.path[track.path.length - 1]!.t) {
        const pos = samplePath(track.path, time)!
        return { remaining: 0, motion: { ...pos, vx: 0, vy: 0 }, face: track.heldFace }
      }
      const duration = item === 'compass' ? 1500 : 750
      const remaining = Math.max(0, 1 - (time - (this.started.get(item) ?? -Infinity)) / duration)
      return { remaining, motion: action?.motion, face: action?.value ?? initial }
    }
    const die = (item: Die, initial: number) => {
      const state = pose(item, initial)
      return {
        ...state,
        rotation: dieRotation(item, state.face, state.remaining, this.from.get(item), state.motion),
      }
    }
    const compass = pose('compass', 0)
    return {
      lamp: !this.latest.get('lamp')?.value,
      needle: needleAngle(this.spins, now),
      compass,
      die1: die('die1', 5),
      die2: die('die2', 3),
    }
  }
}

export type ToyFrame = ReturnType<TableToys['frame']>
