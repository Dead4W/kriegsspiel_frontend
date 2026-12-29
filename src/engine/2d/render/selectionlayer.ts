import type {world} from "@/engine/world/world.ts";
import {ShapePainter} from "@/engine/2d/render/shapepainter.ts";
import {getPlayerColor} from "@/game/playerColor.ts";

/** Рамки выделения других игроков; сами выделенные юниты обводит unitlayer. */
export class SelectionLayer {
  private painter = new ShapePainter()

  draw(ctx: CanvasRenderingContext2D, w: world) {
    for (const { name, frame } of w.selections.list()) {
      if (!frame) continue
      const color = getPlayerColor(name)
      this.painter.draw(ctx, w.camera, [
        { type: 'rect', from: frame.from, to: frame.to, color, width: 1, fillColor: `${color}26` },
      ])
    }
  }
}
