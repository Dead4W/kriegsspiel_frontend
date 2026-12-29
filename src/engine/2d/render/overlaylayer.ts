import type {world} from '@/engine/world/world.ts'
import {ShapePainter} from '@/engine/2d/render/shapepainter.ts'

export class overlaylayer {
  private painter = new ShapePainter()

  draw(ctx: CanvasRenderingContext2D, w: world) {
    this.painter.draw(ctx, w.camera, w.overlay.list())
  }
}
