import { TABLE_MARGIN_X, TABLE_MARGIN_Y } from '../tableRoom'
import type { vec2 } from '../types'
import type { ToyFrame } from './tableToys'
import {
  CAT_RADIUS,
  catPlace,
  isPresent,
  MOVABLES,
  movables,
  type Desk,
  type Movable,
} from './toyCatalog'

type Obstacle = vec2 & { radius: number }
export type Motion = vec2 & { vx: number; vy: number; obstacles?: Obstacle[] }
export type Sample = Desk & vec2

export function obstaclesFor(
  frame: ToyFrame,
  desk: Desk,
  item: Movable,
  counts: (other: Movable) => boolean = () => true,
): Obstacle[] {
  return movables
    .filter((other) => other !== item && isPresent(desk, other) && counts(other))
    .map((other) => ({ ...position(frame, desk, other), radius: MOVABLES[other].radius }))
}

export function validMotion(m: Motion) {
  const finite = (v: number) => Number.isFinite(v) && Math.abs(v) <= 180
  return (
    m &&
    [m.x, m.y, m.vx, m.vy].every(finite) &&
    (m.obstacles === undefined ||
      (Array.isArray(m.obstacles) &&
        m.obstacles.length <= 32 &&
        m.obstacles.every(
          (o) =>
            o && finite(o.x) && finite(o.y) && finite(o.radius) && o.radius > 0 && o.radius <= 10,
        )))
  )
}

/** Лампа, книги и кот стоят на месте: под ними предмет остановиться не должен. */
export function fixedObstacles(desk: Desk): Obstacle[] {
  const side = desk.tw - TABLE_MARGIN_X / 2
  const end = desk.th - TABLE_MARGIN_Y / 2
  const fixed = [
    { x: -side, y: -end, radius: 6 },
    { x: side, y: -end + 1, radius: 8 },
  ]
  return isPresent(desk, 'cat') ? [...fixed, { ...catPlace(desk), radius: CAT_RADIUS }] : fixed
}

// Оставляем всю фигуру на столе, за границей игрового листа.
export function constrain(
  desk: Desk,
  item: Movable,
  point: vec2,
  previous: vec2,
  obstacles?: Obstacle[],
): vec2 {
  const { tw, th } = desk
  const { radius } = MOVABLES[item]
  const edgeX = tw - TABLE_MARGIN_X + radius + 1
  const edgeY = th - TABLE_MARGIN_Y + radius + 1
  const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v))
  let x = clamp(point.x, tw - radius - 1)
  let y = clamp(point.y, th - radius - 1)
  if (Math.abs(x) < edgeX && Math.abs(y) < edgeY) {
    if (
      Math.abs(previous.x) >= edgeX &&
      (Math.abs(previous.y) < edgeY || edgeX - Math.abs(x) < edgeY - Math.abs(y))
    ) {
      x = Math.sign(previous.x) * edgeX
    } else {
      y = (Math.sign(previous.y) || 1) * edgeY
    }
  }
  // Если предметы уже соприкоснулись, разъехаться они должны свободно.
  const blocked = (cx: number, cy: number, r: number) => {
    const distance = Math.hypot(x - cx, y - cy)
    return distance < r + radius && distance <= Math.hypot(previous.x - cx, previous.y - cy)
  }
  if ([...fixedObstacles(desk), ...(obstacles ?? [])].some((o) => blocked(o.x, o.y, o.radius))) {
    return { x: previous.x, y: previous.y }
  }
  return { x, y }
}

export function position(frame: ToyFrame, desk: Desk, item: Movable): vec2 {
  const { motion, remaining } = frame[item]
  if (!motion) return MOVABLES[item].place(desk)
  let p = constrain(desk, item, motion, motion)
  let { vx, vy } = motion
  if (!vx && !vy) return p
  // Одинаковый шаг на всех клиентах, независимо от FPS и задержки доставки.
  const steps = Math.round((1 - remaining) * 60)
  for (let i = 0; i < steps; i++) {
    const next = { x: p.x + vx / 60, y: p.y + vy / 60 }
    p = constrain(desk, item, next, p, motion.obstacles)
    vx *= next.x === p.x ? 0.94 : -0.52
    vy *= next.y === p.y ? 0.94 : -0.52
  }
  return p
}
