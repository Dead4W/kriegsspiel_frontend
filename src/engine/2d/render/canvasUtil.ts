import { isScreenPointVisible } from '@/engine/2d/render/culling.ts'

export function drawDashedArrow(
  ctx: CanvasRenderingContext2D,
  from: { x: number; y: number },
  to: { x: number; y: number },
  color = 'white',
  zoom = 1
) {
  const headLen = 8 * zoom

  const dx = to.x - from.x
  const dy = to.y - from.y
  const angle = Math.atan2(dy, dx)

  ctx.save()

  ctx.strokeStyle = color
  ctx.lineWidth = 2 * zoom
  ctx.setLineDash([6 * zoom, 4 * zoom])

  // линия
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.lineTo(to.x, to.y)
  ctx.stroke()

  ctx.setLineDash([])

  // стрелка
  ctx.beginPath()
  ctx.moveTo(to.x, to.y)
  ctx.lineTo(
    to.x - headLen * Math.cos(angle - Math.PI / 6),
    to.y - headLen * Math.sin(angle - Math.PI / 6)
  )
  ctx.lineTo(
    to.x - headLen * Math.cos(angle + Math.PI / 6),
    to.y - headLen * Math.sin(angle + Math.PI / 6)
  )
  ctx.closePath()

  ctx.fillStyle = color
  ctx.fill()

  ctx.restore()
}

function drawMoveIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  size: number,
  color: string
) {
  ctx.save()

  ctx.translate(x, y)
  ctx.rotate(angle - 80)

  ctx.fillStyle = color
  ctx.font = `${size * 2}px system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  ctx.fillText('👣', 0, 0)

  ctx.restore()
}

export function drawMoveArrowChainIcons(
  ctx: CanvasRenderingContext2D,
  from: { x: number; y: number },
  to: { x: number; y: number },
  color: string,
  zoom: number
) {
  // ===== WORLD SPACE =====
  const dx = to.x - from.x
  const dy = to.y - from.y
  const dist = Math.hypot(dx, dy)
  if (dist === 0) return

  const angle = Math.atan2(dy, dx)
  const dirX = Math.cos(angle)
  const dirY = Math.sin(angle)

  // 🔒 фиксированная геометрия в мире
  const step = 64          // расстояние между иконками

  for (let d = step / 2; d < dist; d += step) {
    // точка в МИРЕ
    const wx = from.x + dirX * d
    const wy = from.y + dirY * d

    // ===== SCREEN SPACE =====
    const cam = window.ROOM_WORLD.camera
    const p  = cam.worldToScreen({ x: wx,  y: wy  })

    const size = 6 * zoom
    if (!isScreenPointVisible(p.x, p.y, cam, size * 2)) continue

    drawMoveIcon(ctx, p.x, p.y, angle, size, color)
  }
}
