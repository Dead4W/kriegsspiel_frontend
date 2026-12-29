import type {world} from "@/engine/world/world.ts";
import type {vec2} from "@/engine/types.ts";
import type {PaintStroke} from "@/engine/types/paintTypes.ts";
import {groupStrokesByBoard} from "@/engine/world/paintBoards.ts";

type Cam = {
  zoom: number
  worldToScreen(p: vec2): vec2
}

type PaintCanvas = {
  canvas: OffscreenCanvas | HTMLCanvasElement
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
}

function createPaintCanvas(width: number, height: number): PaintCanvas {
  const canvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement('canvas'), { width, height })
  return { canvas, ctx: canvas.getContext('2d') as PaintCanvas['ctx'] }
}

export class PaintLayer {
  /** Чужие доски рисуются отдельно, см. groupStrokesByBoard */
  private boardCanvas?: PaintCanvas
  private bufferCanvas?: OffscreenCanvas | HTMLCanvasElement
  private bufferCtx?: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
  private bufferW = 0
  private bufferH = 0
  private dirty = true
  private lastPaintVersion = -1
  private lastCamSig?: { x: number; y: number; zoom: number; vpW: number; vpH: number }

  private ensureBuffer(viewportW: number, viewportH: number) {
    const dpr = window.devicePixelRatio || 1
    const targetW = Math.floor(viewportW * dpr)
    const targetH = Math.floor(viewportH * dpr)

    if (!this.bufferCanvas || !this.bufferCtx || this.bufferW !== targetW || this.bufferH !== targetH) {
      const buffer = createPaintCanvas(targetW, targetH)
      this.bufferCanvas = buffer.canvas
      this.bufferCtx = buffer.ctx
      this.boardCanvas = undefined
      this.bufferW = targetW
      this.bufferH = targetH
      this.dirty = true
    }

    // Match main renderer coordinates (CSS px) by applying DPR transform.
    ;(this.bufferCtx as any).setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  draw(ctx: CanvasRenderingContext2D, w: world) {
    const cam = w.camera as unknown as Cam
    const strokes = w.paint.list()
    if (!strokes.length) return

    // Draw paint into its own buffer so eraser doesn't affect the map layer.
    const vpW = w.camera.viewport.x
    const vpH = w.camera.viewport.y
    this.ensureBuffer(vpW, vpH)
    const bctx = this.bufferCtx!

    const camSig = { x: w.camera.pos.x, y: w.camera.pos.y, zoom: w.camera.zoom, vpW, vpH }
    const paintVersion = w.paint.getVersion()

    const needRebuild =
      this.dirty ||
      this.lastPaintVersion !== paintVersion ||
      !this.lastCamSig ||
      this.lastCamSig.x !== camSig.x ||
      this.lastCamSig.y !== camSig.y ||
      this.lastCamSig.zoom !== camSig.zoom ||
      this.lastCamSig.vpW !== camSig.vpW ||
      this.lastCamSig.vpH !== camSig.vpH

    if (needRebuild) {
      bctx.clearRect(0, 0, vpW, vpH)
      const boards = groupStrokesByBoard(strokes, window.PLAYER.team)
      for (const [index, boardStrokes] of boards.entries()) {
        if (index === 0) {
          this.drawStrokes(bctx, cam, boardStrokes)
          continue
        }
        this.boardCanvas ??= createPaintCanvas(this.bufferW, this.bufferH)
        const { canvas, ctx: boardCtx } = this.boardCanvas
        const dpr = window.devicePixelRatio || 1
        boardCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
        boardCtx.clearRect(0, 0, vpW, vpH)
        this.drawStrokes(boardCtx, cam, boardStrokes)
        bctx.drawImage(canvas, 0, 0, vpW, vpH)
      }

      this.lastPaintVersion = paintVersion
      this.lastCamSig = camSig
      this.dirty = false
    }

    // Composite the paint buffer over the already drawn map.
    // drawImage arguments are in CSS px because main ctx already has DPR transform.
    ctx.drawImage(this.bufferCanvas as any, 0, 0, vpW, vpH)
  }

  private drawStrokes(ctx: PaintCanvas['ctx'], cam: Cam, strokes: PaintStroke[]) {
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    for (const s of strokes) {
      const n = s.points.length >> 1
      if (n < 2) continue

      const mode = s.mode ?? 'draw'
      ctx.globalCompositeOperation = mode === 'erase' ? 'destination-out' : 'source-over'
      ctx.strokeStyle = s.color
      ctx.lineWidth = Math.max(1, s.width * cam.zoom)

      ctx.beginPath()
      const p0 = cam.worldToScreen({ x: s.points[0]!, y: s.points[1]! })
      ctx.moveTo(p0.x, p0.y)

      for (let i = 1; i < n; i++) {
        const p = cam.worldToScreen({ x: s.points[i << 1]!, y: s.points[(i << 1) + 1]! })
        ctx.lineTo(p.x, p.y)
      }

      ctx.stroke()
    }

    ctx.restore()
  }
}
