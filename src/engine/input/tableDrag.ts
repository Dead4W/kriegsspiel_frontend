import type { vec2 } from '../types'
import { InputLifecycle } from './lifecycle'
import { capturePointer, releasePointer } from './pointerCapture'
import { obstaclesFor, position, type Sample } from '../world/deskMotion'
import { dragThrough } from '../world/deskPush'
import type { TableToys } from '../world/tableToys'
import { fireCannon } from '../world/cannonShot'
import { isMovable, MOVABLES, normalizeDegrees, type Movable, type Toy } from '../world/toyCatalog'

// Пушку тянут за дуло: длиннее поводок — плавнее поворот.
const CANNON_LEASH = 4

// Both renderers project pointer samples onto the same tabletop plane.
export function bindTableDrag(
  canvas: HTMLCanvasElement,
  project: (event: PointerEvent) => Sample | null,
  pick: (event: PointerEvent, point: Sample) => Toy | null,
  state: () => TableToys | undefined,
  trackCursor?: (event: PointerEvent) => void,
) {
  const lifecycle = new InputLifecycle()
  function begin(e: PointerEvent) {
    const toys = state()
    const start = project(e)
    if (!toys || !start) return
    const item = pick(e, start)
    if (!item) return
    if (!isMovable(item)) {
      toys.play(item)
      return { id: e.pointerId, update: () => {} }
    }
    const frame = toys.frame()
    const origin = position(frame, start, item)
    toys.beginDrag(item, origin)
    const touched = new Set<Movable>()
    let last = origin
    let time = e.timeStamp
    let moved = false
    let heading = frame.cannon.angle
    const radians = (heading * Math.PI) / 180
    let tail = {
      x: origin.x - Math.cos(radians) * CANNON_LEASH,
      y: origin.y - Math.sin(radians) * CANNON_LEASH,
    }
    const steer = (pos: vec2) => {
      const angle = Math.atan2(pos.y - tail.y, pos.x - tail.x)
      tail = {
        x: pos.x - Math.cos(angle) * CANNON_LEASH,
        y: pos.y - Math.sin(angle) * CANNON_LEASH,
      }
      heading = (angle * 180) / Math.PI
    }
    let vx = 0,
      vy = 0
    return {
      id: e.pointerId,
      update(event?: PointerEvent, release = false) {
        const point = event && project(event)
        if (point && event) {
          const dx = point.x - start.x,
            dy = point.y - start.y
          if (Math.hypot(dx, dy) > 0.35) moved = true
          const wanted = { x: origin.x + dx, y: origin.y + dy }
          const now = toys.frame()
          const { pos: next, pushed } = moved
            ? dragThrough(now, start, item, last, wanted)
            : { pos: last, pushed: new Map<Movable, vec2>() }
          for (const [other, place] of pushed) {
            if (!touched.has(other)) toys.beginDrag(other, position(now, start, other))
            touched.add(other)
            toys.play(other, { ...place, vx: 0, vy: 0 }, true)
          }
          if (next.x !== last.x || next.y !== last.y) {
            const dt = Math.max(8, event.timeStamp - time)
            const factor = Math.min(
              1000 / dt,
              MOVABLES[item].speed / Math.hypot(next.x - last.x, next.y - last.y),
            )
            vx = (next.x - last.x) * factor
            vy = (next.y - last.y) * factor
            last = next
            steer(next)
            time = event.timeStamp
          }
        }
        if (release && !moved && event) {
          if (item === 'cannon') fireCannon(toys, start)
          else toys.play(item, { ...origin, vx: 0, vy: 0 })
        } else if (moved) {
          const fling = release && event && event.timeStamp - time < 95 && Math.hypot(vx, vy) > 10
          toys.play(
            item,
            // Препятствия нужны только для отскоков после броска.
            fling
              ? { ...last, obstacles: obstaclesFor(toys.frame(), start, item), vx, vy }
              : { ...last, vx: 0, vy: 0 },
            !fling,
            item === 'cannon' ? normalizeDegrees(heading) : undefined,
          )
        }
      },
    }
  }
  let drag: ReturnType<typeof begin>
  let consumed = false
  lifecycle.listen(
    canvas,
    'pointerdown',
    (event: PointerEvent) => {
      if (event.button !== 0 || drag) return
      drag = begin(event)
      consumed = !!drag
      if (!drag) return
      event.stopImmediatePropagation()
      capturePointer(canvas, event.pointerId)
      canvas.style.cursor = 'grabbing'
    },
    true,
  )
  lifecycle.listen(
    canvas,
    'pointermove',
    (event: PointerEvent) => {
      if (!drag || drag.id !== event.pointerId) return
      event.stopImmediatePropagation()
      trackCursor?.(event)
      drag.update(event)
    },
    true,
  )
  function finish(event?: PointerEvent) {
    if (!drag || (event && drag.id !== event.pointerId)) return
    const active = drag
    drag = undefined
    event?.stopImmediatePropagation()
    if (event?.type === 'pointerup') trackCursor?.(event)
    active.update(event?.type === 'pointerup' ? event : undefined, true)
    releasePointer(canvas, active.id)
    canvas.style.cursor = 'default'
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'])
    lifecycle.listen(canvas, name, finish, true)
  lifecycle.listen(window, 'blur', () => finish())
  lifecycle.listen(
    canvas,
    'click',
    (e: MouseEvent) => {
      if (consumed && e.button === 0) {
        e.stopImmediatePropagation()
        consumed = false
      }
    },
    true,
  )
  return () => {
    finish()
    lifecycle.dispose()
  }
}
