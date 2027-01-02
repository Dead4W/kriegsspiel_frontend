import { bindTableDrag } from '@/engine/input/tableDrag'
import { position, type Sample } from '@/engine/world/deskMotion'
import {
  isTableInteriorEnabled,
  UNITS_PER_MAP_SIDE,
  TABLE_MARGIN_X,
  TABLE_MARGIN_Y,
} from '@/engine/tableRoom'
import {
  CAT_RADIUS,
  catPlace,
  isPresent,
  MOVABLES,
  movables,
  type Toy,
} from '@/engine/world/toyCatalog'
import type { world } from '@/engine/world/world'
import type { vec2 } from '@/engine/types'
import { sub } from '@/engine/math'
import { InputLifecycle } from '@/engine/input/lifecycle'
import { capturePointer } from '@/engine/input/pointerCapture'
import { canWriteGameState } from '@/game/roomGuards.ts'

function tabletop(w: world, pos: vec2): Sample | null {
  if (!isTableInteriorEnabled()) return null
  const { min, max } = w.camera.bounds
  const unit = Math.max(max.x - min.x, max.y - min.y) / UNITS_PER_MAP_SIDE
  if (!(unit > 0)) return null
  const x = (pos.x - (max.x + min.x) / 2) / unit
  const y = (pos.y - (max.y + min.y) / 2) / unit
  return {
    x,
    y,
    tw: (max.x - min.x) / (2 * unit) + TABLE_MARGIN_X,
    th: (max.y - min.y) / (2 * unit) + TABLE_MARGIN_Y,
  }
}

function toyAt(w: world, point: Sample | null): Toy | null {
  if (!point) return null
  const { x, y, tw, th } = point
  const frame = w.tableToys.frame()
  for (const item of movables) {
    if (!isPresent(point, item)) continue
    const center = position(frame, point, item)
    if (Math.hypot(x - center.x, y - center.y) <= MOVABLES[item].radius) return item
  }
  const near = (cx: number, cy: number, radius: number) => Math.hypot(x - cx, y - cy) <= radius
  const side = TABLE_MARGIN_X / 2 - tw
  const end = th - TABLE_MARGIN_Y / 2
  if (near(side, -end, 5.5)) return 'lamp'
  if (near(side - 1, end - 0.5, 6.5)) return 'letter'
  const cat = catPlace(point)
  if (isPresent(point, 'cat') && near(cat.x, cat.y, CAT_RADIUS)) return 'cat'
  return null
}

export function bindPointer(canvas: HTMLCanvasElement, w: world) {
  let dragging = false
  let last: vec2 | null = null
  let current: vec2 | null = null
  let needUpdate = false
  const lifecycle = new InputLifecycle()
  let rafId: number | null = null

  // отключаем контекстное меню
  const onContextMenu = (e: Event) => {
    const el = e.target as HTMLElement | null
    if (!el) return

    // Keep native context menu in chat and editable controls.
    if (
      el.closest('.krig-chat') ||
      el.closest('input, textarea, [contenteditable=""], [contenteditable="true"]')
    ) {
      return
    }

    e.preventDefault()
  }
  lifecycle.listen(document.body, 'contextmenu', onContextMenu)

  lifecycle.add(
    bindTableDrag(
      canvas,
      (event) => {
        if (dragging) return null
        const rect = canvas.getBoundingClientRect()
        return tabletop(
          w,
          w.camera.screenToWorld({ x: event.clientX - rect.left, y: event.clientY - rect.top }),
        )
      },
      (_, point) => toyAt(w, point),
      () => w.tableToys,
      (event) => {
        // Захват предмета блокирует обработчики карты, но курсор продолжает движение.
        const rect = canvas.getBoundingClientRect()
        needUpdate = false
        w.cursor.setCurrentPos(
          w.camera.screenToWorld({
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          }),
        )
      },
    ),
  )

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 2) return
    if (window.INPUT.IGNORE_DRAG) return
    // При наличии прав на изменение игры ПКМ у выделения создаёт
    // контекстный приказ. Для наблюдателя ПКМ остаётся перетаскиванием камеры.
    if (canWriteGameState() && w.units.getSelected().length > 0) return

    dragging = true
    last = { x: e.clientX, y: e.clientY }
    current = last

    canvas.style.cursor = 'grabbing'
    capturePointer(canvas, e.pointerId)
  }
  lifecycle.listen(canvas, 'pointerdown', onPointerDown, true)

  const onPointerUp = (e: PointerEvent) => {
    if (e.button !== 2) return

    dragging = false
    last = null
    current = null
    canvas.style.cursor = 'default'
  }
  lifecycle.listen(canvas, 'pointerup', onPointerUp)

  const onPointerLeave = () => {
    dragging = false
    last = null
    current = null
    canvas.style.cursor = 'default'
  }
  lifecycle.listen(canvas, 'pointerleave', onPointerLeave)

  const onPointerMove = (e: PointerEvent) => {
    current = { x: e.clientX, y: e.clientY }
    needUpdate = true
  }
  lifecycle.listen(canvas, 'pointermove', onPointerMove)

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()

    const cam = w.camera
    const rect = canvas.getBoundingClientRect()

    const mouseScreen = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    }

    const before = cam.screenToWorld(mouseScreen)

    const dir = Math.sign(e.deltaY)
    const oldZoom = cam.zoom
    // Пределы зума задаёт камера: она знает, ограничена ли она всей картой
    // или активными зонами.
    const minZoom = cam.getMinZoom()
    const maxZoom = cam.getMaxZoom()

    const targetZoom = oldZoom * (dir > 0 ? 0.9 : 1.1)
    const newZoom = Math.min(maxZoom, Math.max(minZoom, targetZoom))

    if (newZoom === oldZoom) return

    cam.zoom = newZoom

    const after = cam.screenToWorld(mouseScreen)
    cam.pos.x += before.x - after.x
    cam.pos.y += before.y - after.y

    cam.clampToWorld()
    w.events.emit('camera', {}).then()
  }
  lifecycle.listen(canvas, 'wheel', onWheel, { passive: false })

  function frame() {
    if (needUpdate && current) {
      // обновляем курсор
      const worldPos = w.camera.screenToWorld(current)
      if (!dragging) {
        if (toyAt(w, tabletop(w, worldPos))) canvas.style.cursor = 'pointer'
        else if (canvas.style.cursor === 'pointer') canvas.style.cursor = 'default'
      }
      w.cursor.setCurrentPos(worldPos)

      if (dragging && last) {
        const delta = sub(current, last)

        w.camera.pos.x -= delta.x / w.camera.zoom
        w.camera.pos.y -= delta.y / w.camera.zoom
        w.camera.clampToWorld()

        // w.events.emit('changed', { reason: 'camera' })
        last = current
      }

      needUpdate = false
    }

    rafId = requestAnimationFrame(frame)
  }

  rafId = requestAnimationFrame(frame)

  const onMouseEnter = () => {
    canvas.style.cursor = dragging ? 'grabbing' : 'default'
  }
  lifecycle.listen(canvas, 'mouseenter', onMouseEnter)

  const onMouseLeave = () => {
    canvas.style.cursor = 'default'
  }
  lifecycle.listen(canvas, 'mouseleave', onMouseLeave)

  return () => {
    dragging = false
    last = null
    current = null
    needUpdate = false
    canvas.style.cursor = 'default'

    if (rafId != null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }

    lifecycle.dispose()
  }
}
