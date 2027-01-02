import { InputLifecycle } from './lifecycle'
import { capturePointer, releasePointer } from './pointerCapture'
import { constrain, obstaclesFor, position, type Sample } from '../world/deskMotion'
import type { TableToys, Toy } from '../world/tableToys'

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
    if (item === 'lamp') {
      toys.play(item)
      return { id: e.pointerId, update: () => {} }
    }
    const frame = toys.frame()
    const origin = position(frame, start, item)
    toys.beginDrag(item, origin)
    const obstacles = obstaclesFor(frame, start, item)
    let last = origin
    let time = e.timeStamp
    let moved = false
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
          const next = constrain(
            start,
            item,
            { x: origin.x + dx, y: origin.y + dy },
            last,
            obstacles,
          )
          if (next.x !== last.x || next.y !== last.y) {
            const dt = Math.max(8, event.timeStamp - time)
            const limit = item === 'compass' ? 40 : 155
            const factor = Math.min(1000 / dt, limit / Math.hypot(next.x - last.x, next.y - last.y))
            vx = (next.x - last.x) * factor
            vy = (next.y - last.y) * factor
            last = next
            time = event.timeStamp
          }
        }
        if (release && !moved && event) {
          toys.play(item, { ...origin, vx: 0, vy: 0 })
        } else if (moved) {
          const fling = release && event && event.timeStamp - time < 95 && Math.hypot(vx, vy) > 10
          toys.play(item, { ...last, obstacles, vx: fling ? vx : 0, vy: fling ? vy : 0 }, !fling)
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
