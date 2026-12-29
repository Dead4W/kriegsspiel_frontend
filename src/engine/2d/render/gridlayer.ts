import type { world } from '@/engine/world/world'
import type { vec2 } from '@/engine/types'
import { CLIENT_SETTING_KEYS } from '@/enums/clientSettingsKeys'

const GRID_STEP = 100
// При отдалении шаг удваивается, чтобы линии не сливались.
const MIN_LINE_GAP_PX = 30

const LINE_COLOR = 'rgba(0, 0, 0, 0.18)'
// Размеры подписи заданы в пикселях карты и масштабируются вместе с ней.
const LABEL_SIZE = 9
const LABEL_OFFSET = 3
const LABEL_SHADOW_OFFSET = 1
// Мельче этого на экране подпись не прочитать, не рисуем.
const MIN_LABEL_SIZE_PX = 5
const LABEL_COLOR = 'rgba(0, 0, 0, 0.6)'
const LABEL_SHADOW_COLOR = 'rgba(255, 255, 255, 0.6)'

/** Шаг сетки в пикселях карты, при котором на экране между линиями не меньше minGapPx. */
export function getGridStep(zoom: number, minGapPx: number): number {
  let step = GRID_STEP
  while (step * zoom < minGapPx) step *= 2
  return step
}

/** Координатная сетка: линии и подпись "x y" в левом верхнем углу клетки. */
export class GridLayer {
  draw(ctx: CanvasRenderingContext2D, w: world) {
    if (!window.CLIENT_SETTINGS[CLIENT_SETTING_KEYS.SHOW_GRID]) return

    const cam = w.camera
    const from = cam.screenToWorld({ x: 0, y: 0 })
    const to = cam.screenToWorld(cam.viewport)
    const minX = Math.max(0, from.x)
    const minY = Math.max(0, from.y)
    const maxX = Math.min(cam.worldSize.x, to.x)
    const maxY = Math.min(cam.worldSize.y, to.y)
    if (minX >= maxX || minY >= maxY) return

    ctx.save()

    const lineStep = getGridStep(cam.zoom, MIN_LINE_GAP_PX)
    const start = cam.worldToScreen({ x: minX, y: minY })
    const end = cam.worldToScreen({ x: maxX, y: maxY })

    ctx.beginPath()
    for (let x = Math.ceil(minX / lineStep) * lineStep; x <= maxX; x += lineStep) {
      const sx = cam.worldToScreen({ x, y: 0 }).x
      ctx.moveTo(sx, start.y)
      ctx.lineTo(sx, end.y)
    }
    for (let y = Math.ceil(minY / lineStep) * lineStep; y <= maxY; y += lineStep) {
      const sy = cam.worldToScreen({ x: 0, y }).y
      ctx.moveTo(start.x, sy)
      ctx.lineTo(end.x, sy)
    }
    ctx.strokeStyle = LINE_COLOR
    ctx.lineWidth = 1
    ctx.stroke()

    const labelSize = LABEL_SIZE * cam.zoom
    if (labelSize >= MIN_LABEL_SIZE_PX) {
      this.drawLabels(ctx, cam, lineStep, labelSize, { x: minX, y: minY }, { x: maxX, y: maxY })
    }

    ctx.restore()
  }

  private drawLabels(
    ctx: CanvasRenderingContext2D,
    cam: world['camera'],
    step: number,
    size: number,
    min: vec2,
    max: vec2,
  ) {
    const offset = LABEL_OFFSET * cam.zoom
    const shadow = LABEL_SHADOW_OFFSET * cam.zoom

    // Начинаем с клетки, чей угол может быть чуть за краем экрана:
    // её подпись ещё частично видна.
    ctx.font = `${size}px system-ui, sans-serif`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    for (let x = Math.floor(min.x / step) * step; x < max.x; x += step) {
      for (let y = Math.floor(min.y / step) * step; y < max.y; y += step) {
        const p = cam.worldToScreen({ x, y })
        const label = `${x} ${y}`
        const lx = p.x + offset
        const ly = p.y + offset
        ctx.fillStyle = LABEL_SHADOW_COLOR
        ctx.fillText(label, lx + shadow, ly + shadow)
        ctx.fillStyle = LABEL_COLOR
        ctx.fillText(label, lx, ly)
      }
    }
  }
}
