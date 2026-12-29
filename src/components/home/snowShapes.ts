import { COLUMN_WIDTH } from './snowPile'

/** Raster scale of the glyphs: half-pixel precision is enough for the snow. */
const GLYPH_SCALE = 2
const INK_ALPHA = 128

/** The top edge of a box with rounded corners. */
export function boxDrops(width: number, cornerRadius: number): Float32Array {
  const r = Math.min(cornerRadius, width / 2)
  const count = Math.max(2, Math.floor(width / COLUMN_WIDTH) + 1)
  return Float32Array.from({ length: count }, (_, i) => {
    const x = i * COLUMN_WIDTH
    const inset = r - Math.min(x, width - x)
    return inset <= 0 ? 0 : r - Math.sqrt(Math.max(0, r * r - inset * inset))
  })
}

export interface TextShape {
  drops: Float32Array
  /** The inked area relative to the element. */
  left: number
  top: number
  width: number
  height: number
}

/** The top edge of the letters; columns between them are Infinity. */
export function textShape(el: HTMLElement): TextShape | null {
  const node = el.firstChild
  if (!(node instanceof Text)) return null

  const box = el.getBoundingClientRect()
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(box.width * GLYPH_SCALE)
  canvas.height = Math.ceil(box.height * GLYPH_SCALE)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx || !canvas.width || !canvas.height) return null

  const style = getComputedStyle(el)
  ctx.scale(GLYPH_SCALE, GLYPH_SCALE)
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const ascent = ctx.measureText(node.data).fontBoundingBoxAscent

  // Letters are placed one by one where the browser put them: spacing and wrapping included.
  const range = document.createRange()
  for (let i = 0; i < node.length; i++) {
    range.setStart(node, i)
    range.setEnd(node, i + 1)
    const rect = range.getBoundingClientRect()
    ctx.fillText(node.data[i]!, rect.left - box.left, rect.top - box.top + ascent)
  }

  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const step = COLUMN_WIDTH * GLYPH_SCALE
  const tops = new Float32Array(Math.ceil(width / step)).fill(Infinity)
  let bottom = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3]! < INK_ALPHA) continue
      const column = Math.floor(x / step)
      tops[column] = Math.min(tops[column]!, y / GLYPH_SCALE)
      bottom = y / GLYPH_SCALE
    }
  }

  const first = tops.findIndex(Number.isFinite)
  if (first < 0) return null
  let last = tops.length - 1
  while (!Number.isFinite(tops[last])) last--
  const inked = tops.slice(first, last + 1)
  const top = Math.min(...inked)
  return {
    drops: inked.map((y) => y - top),
    // Columns are drawn at their centre.
    left: (first + 0.5) * COLUMN_WIDTH,
    top,
    width: (last - first) * COLUMN_WIDTH,
    height: bottom - top,
  }
}
