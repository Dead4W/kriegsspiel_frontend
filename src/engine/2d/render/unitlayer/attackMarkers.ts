import type { vec2 } from '@/engine/types.ts'
import type { camera } from '@/engine/world/camera'
import { isScreenPointVisible } from '@/engine/2d/render/culling.ts'
import type {
  AttackEffectsFrame,
  AttackPainter,
  BombardmentParams,
  GunfireParams,
} from '@/engine/2d/render/unitlayer/attackEffects.ts'

type Circle = vec2 & { radius: number }

/** World pixels. */
const ICON_STEP = 24
const ICON_SIDE_OFFSET = 6
const ARROW_GAP = 14

const ICON_SIZE = 6

/** Static look of attacks: a chain of arrows, and a circle for area fire. */
export class AttackMarkers implements AttackPainter {
  /** Batteries aimed at the same point share one filled circle. */
  private circlesByPoint = new Map<string, Circle[]>()

  drawGunfire(frame: AttackEffectsFrame, { from, to, color }: GunfireParams) {
    this.drawArrows(frame, from, to, `rgb(${color.r},${color.g},${color.b})`)
  }

  /** The circle itself waits for `flush`. */
  drawBombardment(frame: AttackEffectsFrame, params: BombardmentParams) {
    const { center, color, from } = params
    if (from) this.drawArrows(frame, from, center, `rgb(${color.r},${color.g},${color.b})`)

    const key = `${center.x.toFixed(1)}_${center.y.toFixed(1)}`
    const circle = {
      ...frame.cam.worldToScreen(center),
      radius: Math.max(0, params.radius * frame.cam.zoom),
    }
    const circles = this.circlesByPoint.get(key)
    if (circles) circles.push(circle)
    else this.circlesByPoint.set(key, [circle])
  }

  /** Draws the collected circles above all arrows. Call once per frame. */
  flush({ ctx, cam, opacity }: AttackEffectsFrame) {
    if (!this.circlesByPoint.size) return

    ctx.save()
    ctx.globalAlpha = opacity
    ctx.strokeStyle = 'black'
    ctx.fillStyle = 'rgba(168,85,247,0.45)'
    ctx.lineWidth = cam.zoom
    for (const circles of this.circlesByPoint.values()) {
      circles.sort((a, b) => b.radius - a.radius)
      circles.forEach(({ x, y, radius }, index) => {
        ctx.beginPath()
        ctx.arc(x, y, radius, 0, Math.PI * 2)
        if (index === 0) ctx.fill()
        ctx.stroke()
      })
    }
    ctx.restore()
    this.circlesByPoint.clear()
  }

  private drawArrows({ ctx, cam, opacity }: AttackEffectsFrame, from: vec2, to: vec2, color: string) {
    const dx = to.x - from.x
    const dy = to.y - from.y
    const distance = Math.hypot(dx, dy)
    if (distance === 0) return

    const dirX = dx / distance
    const dirY = dy / distance
    const angle = Math.atan2(dy, dx)
    const size = ICON_SIZE * cam.zoom
    const at = (d: number) =>
      cam.worldToScreen({
        x: from.x + dirX * d - dirY * ICON_SIDE_OFFSET,
        y: from.y + dirY * d + dirX * ICON_SIDE_OFFSET,
      })

    ctx.save()
    ctx.globalAlpha = opacity
    ctx.fillStyle = color
    ctx.font = `${size * 2}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (let d = ICON_STEP; d < distance; d += ICON_STEP) {
      this.drawRotated(ctx, cam, at(d), angle, size, () => ctx.fillText('⚔', 0, 0))
      this.drawRotated(ctx, cam, at(d + ARROW_GAP), angle, size, () => {
        const length = size * 0.9
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.lineTo(-length, -length * 0.6)
        ctx.lineTo(-length, length * 0.6)
        ctx.closePath()
        ctx.fill()
      })
    }
    ctx.restore()
  }

  private drawRotated(
    ctx: CanvasRenderingContext2D,
    cam: camera,
    p: vec2,
    angle: number,
    size: number,
    draw: () => void,
  ) {
    if (!isScreenPointVisible(p.x, p.y, cam, size * 2)) return
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.rotate(angle)
    draw()
    ctx.restore()
  }
}
