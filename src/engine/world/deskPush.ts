import type { vec2 } from '../types'
import { constrain, fixedObstacles, position } from './deskMotion'
import type { ToyFrame } from './tableToys'
import { isPresent, MOVABLES, movables, type Desk, type Movable } from './toyCatalog'

// Зазор, чтобы из-за округления предметы не считались касающимися.
const GAP = 0.01
// Прижатый к краю предмет ищет, с какой стороны выскользнуть.
const ESCAPE_TURNS = [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180]

const distance = (a: vec2, b: vec2) => Math.hypot(a.x - b.x, a.y - b.y)
const reach = (a: Movable, b: Movable) => MOVABLES[a].radius + MOVABLES[b].radius

/** Ближайшее место, где предмет может стоять: лампу, книги и кота он огибает. */
function settle(desk: Desk, item: Movable, point: vec2, previous: vec2) {
  let p = point
  for (const fixed of fixedObstacles(desk)) {
    const min = fixed.radius + MOVABLES[item].radius + GAP
    const gap = distance(p, fixed)
    if (gap >= min || !gap) continue
    p = {
      x: fixed.x + ((p.x - fixed.x) * min) / gap,
      y: fixed.y + ((p.y - fixed.y) * min) / gap,
    }
  }
  return constrain(desk, item, p, previous)
}

/**
 * Тащит предмет к точке и расталкивает всё на пути, в том числе по цепочке.
 * Сам предмет соседи не останавливают.
 */
export function dragThrough(
  frame: ToyFrame,
  desk: Desk,
  item: Movable,
  from: vec2,
  to: vec2,
): { pos: vec2; pushed: Map<Movable, vec2> } {
  const layout = new Map<Movable, vec2>()
  for (const other of movables) {
    if (other !== item && isPresent(desk, other)) layout.set(other, position(frame, desk, other))
  }
  const pushed = new Map<Movable, vec2>()

  const push = (mover: Movable, at: vec2, heading: vec2, chain: Movable[]) => {
    for (const [other, place] of layout) {
      const min = reach(mover, other) + GAP
      if (chain.includes(other) || distance(place, at) >= min - GAP) continue
      const away = distance(place, at)
        ? Math.atan2(place.y - at.y, place.x - at.x)
        : Math.atan2(heading.y, heading.x)
      for (const turn of ESCAPE_TURNS) {
        const angle = away + (turn * Math.PI) / 180
        const target = { x: at.x + Math.cos(angle) * min, y: at.y + Math.sin(angle) * min }
        const next = settle(desk, other, target, place)
        if (distance(next, at) < min - GAP) continue
        layout.set(other, next)
        pushed.set(other, next)
        const shift = { x: next.x - place.x, y: next.y - place.y }
        push(other, next, shift, [...chain, other])
        break
      }
    }
  }

  const pos = settle(desk, item, to, from)
  const heading = { x: pos.x - from.x, y: pos.y - from.y }
  // Мышь может прыгнуть далеко за одно событие: проходим путь мелкими шагами.
  const steps = Math.max(1, Math.ceil(distance(from, pos)))
  for (let i = 1; i <= steps; i++) {
    const wanted = { x: from.x + (heading.x * i) / steps, y: from.y + (heading.y * i) / steps }
    const at = i === steps ? pos : settle(desk, item, wanted, from)
    // Над картой предмет перескакивает, там толкать нечего.
    if (distance(at, wanted) < 1) push(item, at, heading, [item])
  }
  return { pos, pushed }
}
