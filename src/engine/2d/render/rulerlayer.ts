import type {vec2} from "@/engine/types.ts";
import type {world} from "@/engine/world/world.ts";
import type {OverlayItem} from "@/engine/types/overlayTypes.ts";
import type {Ruler} from "@/engine/types/rulerTypes.ts";
import {ShapePainter} from "@/engine/2d/render/shapepainter.ts";

const COLOR = '#3cff00'
const PREVIEW_COLOR = '#3cff0088'
const OUTLINE_COLOR = '#000'
const LABEL_OFFSET = 14
const LABEL_SIZE = 24

function distanceLabel(a: vec2, b: vec2, meters: number, color: string): OverlayItem {
  let angle = Math.atan2(b.y - a.y, b.x - a.x)
  let side = 1
  // Чтобы подпись не оказалась вверх ногами
  if (angle > Math.PI / 2 || angle < -Math.PI / 2) {
    angle += Math.PI
    side = -1
  }

  return {
    type: 'text',
    pos: {
      x: (a.x + b.x) / 2 - Math.sin(angle) * LABEL_OFFSET * side,
      y: (a.y + b.y) / 2 + Math.cos(angle) * LABEL_OFFSET * side,
    },
    text: `${Math.round(meters)} M`,
    angle,
    size: LABEL_SIZE,
    strokeColor: OUTLINE_COLOR,
    strokeWidth: 1,
    color,
  }
}

export function buildRulerShapes(ruler: Ruler, metersPerPixel: number): OverlayItem[] {
  const items: OverlayItem[] = []
  let meters = 0
  let from: vec2 | null = null

  for (const to of ruler.points) {
    if (from) {
      meters += Math.hypot(to.x - from.x, to.y - from.y) * metersPerPixel
      items.push(
        { type: 'line', from, to, color: OUTLINE_COLOR, width: 5 },
        { type: 'line', from, to, color: COLOR, width: 4 },
        distanceLabel(from, to, meters, COLOR),
      )
    }
    from = to
  }

  const to = ruler.preview
  if (from && to && (from.x !== to.x || from.y !== to.y)) {
    meters += Math.hypot(to.x - from.x, to.y - from.y) * metersPerPixel
    items.push(
      { type: 'line', from, to, color: PREVIEW_COLOR, width: 1 },
      distanceLabel(from, to, meters, PREVIEW_COLOR),
    )
  }

  return items
}

export class RulerLayer {
  private painter = new ShapePainter()

  draw(ctx: CanvasRenderingContext2D, w: world) {
    for (const ruler of w.rulers.list()) {
      this.painter.draw(ctx, w.camera, buildRulerShapes(ruler, w.map.metersPerPixel))
    }
  }
}
