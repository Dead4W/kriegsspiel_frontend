import { getIconTexture } from '@/engine/assets/textures.ts'

type IconRowItem = { text: string; image: HTMLImageElement | null; width: number }

export type IconRow = { items: IconRowItem[]; fontSize: number; gap: number; width: number }

/** Image icons are slightly larger than the font, to match the visual size of emoji. */
const IMAGE_SCALE = 1.2

/** Measures a line of icons, where each one is an image URL or plain text. */
export function layoutIconRow(
  ctx: CanvasRenderingContext2D,
  icons: string[],
  fontSize: number,
): IconRow {
  ctx.font = `${fontSize}px system-ui`
  const gap = fontSize * 0.25
  const items = icons.map((text) => {
    const image = getIconTexture(text)
    return { text, image, width: image ? fontSize * IMAGE_SCALE : ctx.measureText(text).width }
  })
  const width = items.reduce((sum, item) => sum + item.width, gap * Math.max(0, items.length - 1))
  return { items, fontSize, gap, width }
}

/** Draws the row centered on the point. An image that is still loading leaves its place empty. */
export function drawIconRow(
  ctx: CanvasRenderingContext2D,
  row: IconRow,
  centerX: number,
  centerY: number,
) {
  ctx.font = `${row.fontSize}px system-ui`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = 'white'

  let x = centerX - row.width / 2
  for (const { text, image, width } of row.items) {
    if (!image) {
      ctx.fillText(text, x, centerY)
    } else if (image.complete && image.naturalWidth > 0) {
      ctx.drawImage(image, x, centerY - width / 2, width, width)
    }
    x += width + row.gap
  }
}
