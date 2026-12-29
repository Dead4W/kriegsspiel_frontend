import type { vec2 } from '@/engine/types.ts'

/** Hidden shooters fire at the same unit from roughly one side: show a single stream. */
const MERGE_ANGLE = (40 * Math.PI) / 180
/** The origin of hidden fire is rounded to this grid. */
const ORIGIN_GRID_METERS = 100
/** How far the origin of hidden fire may slide sideways to face its target. */
const MAX_ORIGIN_SHIFT_METERS = 250

export type FireTarget = {
  id: string
  pos: vec2
  /** Estimated damage per minute. */
  damage: number
}

export type FireSource = {
  id: string
  pos: vec2
  /** The observer sees the shooter itself, so there is nothing to hide. */
  visible: boolean
  targets: FireTarget[]
}

export type ObservedFireStream = {
  id: string
  from: vec2
  to: vec2
  damage: number
  sourceVisible: boolean
}

function average(points: vec2[]): vec2 {
  const sum = points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 })
  return { x: sum.x / points.length, y: sum.y / points.length }
}

function angleBetween(a: number, b: number): number {
  const diff = Math.abs(a - b) % (Math.PI * 2)
  return diff > Math.PI ? Math.PI * 2 - diff : diff
}

/**
 * Turns real enemy fire into what an observer can make out.
 *
 * A visible shooter keeps its own streams. Hidden shooters are never drawn one
 * by one: there is one stream per unit under fire and direction, and its origin
 * depends only on the blurred group center and on the targets, which the
 * observer owns. So the streams cannot be used to count or locate the shooters.
 */
export function buildObservedFire(
  sources: FireSource[],
  metersPerPixel: number,
  groupByDistance: (points: vec2[]) => number[][],
): ObservedFireStream[] {
  const streams: ObservedFireStream[] = []

  for (const source of sources) {
    if (!source.visible) continue
    for (const target of source.targets) {
      streams.push({
        id: `${source.id}:${target.id}`,
        from: source.pos,
        to: target.pos,
        damage: target.damage,
        sourceVisible: true,
      })
    }
  }

  const hidden = sources.filter((source) => !source.visible && source.targets.length > 0)
  const hiddenByTarget = new Map<string, ObservedFireStream[]>()
  const grid = ORIGIN_GRID_METERS / metersPerPixel
  const maxShift = MAX_ORIGIN_SHIFT_METERS / metersPerPixel

  for (const indices of groupByDistance(hidden.map((source) => source.pos))) {
    const group = indices.map((index) => hidden[index]!)
    const center = average(group.map((source) => source.pos))
    center.x = Math.round(center.x / grid) * grid
    center.y = Math.round(center.y / grid) * grid

    const targets = new Map<string, FireTarget>()
    for (const target of group.flatMap((source) => source.targets)) {
      const known = targets.get(target.id)
      if (known) known.damage += target.damage
      else targets.set(target.id, { ...target })
    }

    const targetsCenter = average([...targets.values()].map((target) => target.pos))
    const dx = targetsCenter.x - center.x
    const dy = targetsCenter.y - center.y
    const length = Math.hypot(dx, dy)
    const side = length > 0 ? { x: -dy / length, y: dx / length } : { x: 0, y: 0 }

    for (const target of targets.values()) {
      // Parallel streams instead of a fan: a fan would point at the group center.
      const offset =
        (target.pos.x - targetsCenter.x) * side.x + (target.pos.y - targetsCenter.y) * side.y
      const shift = Math.max(-maxShift, Math.min(maxShift, offset))
      const stream: ObservedFireStream = {
        id: '',
        from: { x: center.x + side.x * shift, y: center.y + side.y * shift },
        to: target.pos,
        damage: target.damage,
        sourceVisible: false,
      }
      const list = hiddenByTarget.get(target.id)
      if (list) list.push(stream)
      else hiddenByTarget.set(target.id, [stream])
    }
  }

  for (const [targetId, candidates] of hiddenByTarget) {
    const merged: (ObservedFireStream & { angle: number })[] = []
    // The strongest direction absorbs its weaker neighbours.
    for (const stream of candidates.sort((a, b) => b.damage - a.damage)) {
      const angle = Math.atan2(stream.from.y - stream.to.y, stream.from.x - stream.to.x)
      const same = merged.find((other) => angleBetween(other.angle, angle) <= MERGE_ANGLE)
      if (same) same.damage += stream.damage
      else merged.push({ ...stream, angle })
    }
    merged.forEach(({ from, to, damage, sourceVisible }, index) => {
      streams.push({ id: `hidden:${targetId}:${index}`, from, to, damage, sourceVisible })
    })
  }

  return streams
}
