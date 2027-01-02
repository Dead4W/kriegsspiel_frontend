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
}

export function dieSpots(pips: number) {
  const spots: Array<[number, number]> = []
  if (pips % 2) spots.push([0, 0])
  if (pips > 1) spots.push([-1, -1], [1, 1])
  if (pips > 3) spots.push([-1, 1], [1, -1])
  if (pips === 6) spots.push([-1, 0], [1, 0])
  return spots
}

export class TableToys {
  private latest = new Map<Toy, TableAction>()
  private outgoing = new Map<Toy, TableAction>()
  private from = new Map<Die, ReturnType<typeof dieRotation>>()
  private started = new Map<Toy, number>()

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
    this.apply(action)
    this.outgoing.set(item, action)
  }

  takeOutgoing() {
    const actions = [...this.outgoing.values()]
    this.outgoing.clear()
    return actions
  }

  apply(action: TableAction) {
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
    const now = performance.now()
    if ((item === 'die1' || item === 'die2') && !action.quiet) {
      this.from.set(item, this.frame(now)[item].rotation)
    }
    this.latest.set(item, action)
    this.started.set(item, action.quiet ? -Infinity : now)
  }

  frame(now = performance.now()) {
    const pose = (item: Movable, initial: number) => {
      const action = this.latest.get(item)
      const duration = item === 'compass' ? 1500 : 750
      const remaining = Math.max(0, 1 - (now - (this.started.get(item) ?? -Infinity)) / duration)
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
    const spin = compass.remaining
    return {
      lamp: !this.latest.get('lamp')?.value,
      needle: -Math.PI * 6 * spin ** 3 + Math.sin(spin * 26) * spin * (1 - spin),
      compass,
      die1: die('die1', 5),
      die2: die('die2', 3),
    }
  }
}

export type ToyFrame = ReturnType<TableToys['frame']>
