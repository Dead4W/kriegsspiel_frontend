import type { MoveFrame, vec2 } from '../types'
import { appendPath, samplePath } from './pathPlayback'
import { playbackclock, type PacketTimeline } from './playbackClock'
import { dieRotation, type Die } from './dieRotation'
import { validMotion, type Motion } from './deskMotion'
import { SHOT_LIFE_MS, type Shot } from './cannonShot'
import {
  blocks,
  isToy,
  isTurnable,
  normalizeDegrees,
  toySpec,
  turnBetween,
  type Block,
  type Movable,
  type Toy,
} from './toyCatalog'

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
  shots?: TimedShot[]
}

export function dieSpots(pips: number) {
  const spots: Array<[number, number]> = []
  if (pips % 2) spots.push([0, 0])
  if (pips > 1) spots.push([-1, -1], [1, 1])
  if (pips > 3) spots.push([-1, 1], [1, -1])
  if (pips === 6) spots.push([-1, 0], [1, 0])
  return spots
}

type TimedShot = Shot & { t: number }

const MAX_SHOTS = 24

const isPacketTime = (t: number) => Number.isFinite(t) && t >= 0 && t <= 1001
const isOnDesk = ({ x, y }: vec2) =>
  Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 180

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

const isDie = (item: Toy): item is Die => item === 'die1' || item === 'die2'

/** Что станет с предметом после нажатия или броска. */
function nextValue(item: Toy, previous: number, thrown: boolean) {
  if (isDie(item)) return 1 + Math.floor(Math.random() * 6)
  switch (item) {
    case 'lamp':
    case 'letter':
      return Number(!previous)
    case 'coin':
      return Math.floor(Math.random() * 2)
    case 'cup':
      // Глоток за глотком, из пустой чашки — снова до краёв.
      return thrown ? previous : previous > 0 ? previous - 1 : toySpec('cup').initial
    case 'compass':
    case 'cat':
      return 0
    case 'cannon':
      return previous
    default:
      return normalizeDegrees(previous + (thrown ? 60 + Math.random() * 240 : 45))
  }
}

export class TableToys {
  private spins: Spin[] = []
  private pendingSpins: number[] = []
  // Выстрелы живут отдельно от пушки: новый не обрывает предыдущий.
  private shots: TimedShot[] = []
  private pendingShots: TimedShot[] = []

  private shootAt(t: number, { x, y, angle }: Shot, now: number) {
    this.shots = [...this.shots.filter((s) => s.t + SHOT_LIFE_MS > now), { t, x, y, angle }].slice(
      -MAX_SHOTS,
    )
  }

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
  private fromAngle = new Map<Toy, number>()
  private started = new Map<Toy, number>()

  private lastMove = new Map<Toy, number>()
  private samples = new Map<Toy, MoveFrame[]>()
  private remote = new Map<
    Toy,
    { id: string; path: MoveFrame[]; since: number; heldFace: number }
  >()

  constructor(private readonly clock = new playbackclock()) {}

  beginDrag(item: Movable, origin: vec2) {
    this.samples.set(item, [{ t: performance.now(), pos: { x: origin.x, y: origin.y } }])
  }

  /** @param turned новый угол предмета, который поворачивают при перетаскивании */
  play(item: Toy, motion?: Motion, quiet = false, turned?: number) {
    const previous = this.latest.get(item)
    const held = this.valueOf(item)
    const thrown = Boolean(motion && (motion.vx || motion.vy))
    const value = turned ?? (quiet ? held : nextValue(item, held, thrown))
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
    if (item === 'cannon' && !quiet && !thrown && motion) {
      this.pendingShots.push({ t: now, x: motion.x, y: motion.y, angle: value })
    }
    this.apply(action, now)
    this.outgoing.set(item, action)
  }

  private valueOf(item: Toy) {
    return this.latest.get(item)?.value ?? toySpec(item).initial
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
      if (action.item === 'cannon' && this.pendingShots.length) {
        const shots = this.pendingShots
          .slice(-MAX_SHOTS)
          .map((shot) => ({ ...shot, t: Math.max(0, shot.t - batchStart) }))
        return { ...action, frames, timeline, shots }
      }
      return { ...action, frames, timeline }
    })
    this.pendingSpins = []
    this.pendingShots = []
    this.outgoing.clear()
    return actions
  }

  apply(action: TableAction, now = performance.now()) {
    if (!action || (action.motion !== undefined && !validMotion(action.motion))) return
    const { item, value, stamp, nonce } = action
    if (!isToy(item)) return
    const [min, max] = toySpec(item).values
    if (
      !Number.isInteger(value) ||
      value < min ||
      value > max ||
      !Number.isSafeInteger(stamp) ||
      stamp < 0 ||
      stamp > Date.now() + 60000 ||
      !Number.isFinite(nonce)
    )
      return
    // Одновременные клики должны дать один итог независимо от порядка доставки.
    const prev = this.latest.get(item)
    if (prev && (prev.stamp > stamp || (prev.stamp === stamp && prev.nonce >= nonce))) return
    const held = this.valueOf(item)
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
        since: timeline.startedAt + frames[0]!.t,
        heldFace: held,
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
    if (item === 'cannon' && action.motion) {
      const { shots, motion } = action
      const track = this.remote.get(item)
      const offset = now - this.clock.timeOf(track?.id, now)
      if (
        track &&
        timeline &&
        Array.isArray(shots) &&
        shots.length <= MAX_SHOTS &&
        shots.every((s) => s && isPacketTime(s.t) && isOnDesk(s) && Number.isFinite(s.angle))
      ) {
        for (const shot of shots) this.shootAt(timeline.startedAt + shot.t + offset, shot, now)
      } else if (!action.quiet && !motion.vx && !motion.vy) {
        this.shootAt(start + offset, { x: motion.x, y: motion.y, angle: value }, now)
      }
    }
    if (isTurnable(item) && !action.quiet) {
      this.fromAngle.set(item, timeline ? held : this.frame(now)[item as 'cannon' | Block].angle)
    }
    if (isDie(item) && !action.quiet) {
      this.from.set(item, timeline ? dieRotation(item, held, 0) : this.frame(now)[item].rotation)
    }
    this.latest.set(item, action)
    this.started.set(item, action.quiet ? -Infinity : start)
  }

  frame(now = performance.now()) {
    const pose = (item: Toy) => {
      const action = this.latest.get(item)
      const track = this.remote.get(item)
      const time = this.clock.timeOf(track?.id, now)
      const value = this.valueOf(item)
      const until = track?.path[track.path.length - 1]!.t
      if (track && time < until!) {
        const pos = samplePath(track.path, time)!
        const progress = Math.max(0, (time - track.since) / (until! - track.since))
        return {
          remaining: 0,
          played: false,
          motion: { ...pos, vx: 0, vy: 0 },
          face: track.heldFace,
          // Пушку поворачивают на ходу, остальные крутятся только после броска.
          angle: action?.quiet ? turnBetween(track.heldFace, value, progress) : track.heldFace,
        }
      }
      const { duration } = toySpec(item)
      const remaining = Math.max(0, 1 - (time - (this.started.get(item) ?? -Infinity)) / duration)
      const { motion } = action ?? {}
      return {
        remaining,
        // Нажали на месте, а не бросили.
        played: remaining > 0 && !motion?.vx && !motion?.vy,
        motion,
        face: value,
        angle: turnBetween(this.fromAngle.get(item) ?? value, value, 1 - remaining ** 2),
      }
    }
    const die = (item: Die) => {
      const state = pose(item)
      return {
        ...state,
        rotation: dieRotation(item, state.face, state.remaining, this.from.get(item), state.motion),
      }
    }
    return {
      lamp: !this.valueOf('lamp'),
      needle: needleAngle(this.spins, now),
      compass: pose('compass'),
      die1: die('die1'),
      die2: die('die2'),
      coin: pose('coin'),
      cup: pose('cup'),
      cannon: pose('cannon'),
      shots: this.shots
        .filter(({ t }) => now >= t && now - t < SHOT_LIFE_MS)
        .map(({ t, x, y, angle }) => ({ x, y, angle, age: now - t })),
      letter: pose('letter'),
      cat: pose('cat'),
      ...(Object.fromEntries(blocks.map((item) => [item, pose(item)])) as Record<
        Block,
        ReturnType<typeof pose>
      >),
    }
  }
}

export type ToyFrame = ReturnType<TableToys['frame']>
