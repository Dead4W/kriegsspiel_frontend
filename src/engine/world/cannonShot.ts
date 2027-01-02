import { TABLE_MARGIN_X, TABLE_MARGIN_Y } from '../tableRoom'
import type { vec2 } from '../types'
import { obstaclesFor, position } from './deskMotion'
import type { TableToys, ToyFrame } from './tableToys'
import { blocks, MOVABLES, type Block, type Desk } from './toyCatalog'

/** От центра пушки до дула. */
export const MUZZLE = 3.8
const RANGE = 126
/** Единиц комнаты в секунду. */
const BALL_SPEED = 93
const BALL_RADIUS = 0.7
const HIT_SPEED = 65
const HIT_CHECK_MS = 16
const SMOKE_MS = 1100
/** Дольше выстрел не виден: ядро долетело, дым рассеялся. */
export const SHOT_LIFE_MS = Math.max(SMOKE_MS, (RANGE / BALL_SPEED) * 1000)

/** Откуда и куда выстрелили: пушку после этого могли увезти. */
export type Shot = vec2 & { angle: number }

const direction = (degrees: number): vec2 => ({
  x: Math.cos((degrees * Math.PI) / 180),
  y: Math.sin((degrees * Math.PI) / 180),
})

/** Ядро не залетает на карту и не падает со стола. */
export function shotLength({ tw, th }: Desk, from: vec2, degrees: number) {
  const dir = direction(degrees)
  let length = 0
  while (length < RANGE) {
    const x = Math.abs(from.x + dir.x * (MUZZLE + length))
    const y = Math.abs(from.y + dir.y * (MUZZLE + length))
    if (x > tw - 1 || y > th - 1) break
    if (x < tw - TABLE_MARGIN_X + 2 && y < th - TABLE_MARGIN_Y + 2) break
    length += 0.5
  }
  return length
}

/** Состояние каждого выстрела для отрисовки: одинаково в 2D и 3D. */
export function shotFrames(frame: ToyFrame, desk: Desk) {
  return frame.shots.map((shot) => {
    const flown = (shot.age / 1000) * BALL_SPEED
    return {
      ...shot,
      smoke: Math.min(1, shot.age / SMOKE_MS),
      ball: flown < shotLength(desk, shot, shot.angle) ? MUZZLE + flown : null,
    }
  })
}

/** Откат от последнего выстрела. */
export function cannonRecoil({ shots }: ToyFrame) {
  const age = Math.min(Infinity, ...shots.map((shot) => shot.age))
  return 1.5 * Math.max(0, 1 - age / 440)
}

/**
 * Стреляет и сбивает фигурки на линии огня. Попадания считает только стрелявший
 * и рассылает как обычные броски, поэтому у всех фигурки отлетят одинаково.
 */
export function fireCannon(toys: TableToys, desk: Desk) {
  const frame = toys.frame()
  const from = position(frame, desk, 'cannon')
  const { angle } = frame.cannon
  toys.play('cannon', { ...from, vx: 0, vy: 0 })

  const dir = direction(angle)
  const length = shotLength(desk, from, angle)
  const start = performance.now()
  const hit = new Set<Block>()
  let checked = 0
  // Фигурки могут ещё лететь от прошлого ядра, поэтому смотрим, где они сейчас.
  const fly = () => {
    const flown = Math.min(length, ((performance.now() - start) / 1000) * BALL_SPEED)
    const now = toys.frame()
    for (const item of blocks) {
      if (hit.has(item)) continue
      const origin = position(now, desk, item)
      const dx = origin.x - from.x
      const dy = origin.y - from.y
      const along = dx * dir.x + dy * dir.y - MUZZLE
      const aside = dy * dir.x - dx * dir.y
      const reach = MOVABLES[item].radius + BALL_RADIUS
      if (along < checked - reach || along > flown || Math.abs(aside) > reach) continue

      const deflect = (aside / reach) * 0.8
      // Дальние летят быстрее, чтобы фигурки не легли стопкой.
      const norm = (HIT_SPEED + hit.size * 18) / Math.hypot(1, deflect)
      hit.add(item)
      toys.beginDrag(item, origin)
      toys.play(item, {
        ...origin,
        vx: (dir.x - dir.y * deflect) * norm,
        vy: (dir.y + dir.x * deflect) * norm,
        // Сквозь строй фигурка пролетает, иначе её запирают соседи.
        obstacles: obstaclesFor(now, desk, item, (other) => !other.startsWith('block')),
      })
    }
    checked = flown
    if (flown < length) setTimeout(fly, HIT_CHECK_MS)
  }
  fly()
}
