import { CLIENT_SETTING_KEYS } from '@/enums/clientSettingsKeys'

/**
 * Общее для 2D и 3D интерьера вокруг карты: размеры, дерево, цвета.
 *
 * Размеры заданы в "единицах комнаты": начало в центре доступной области карты,
 * 100 единиц — её длинная сторона. Поэтому обстановка одинаково смотрится на
 * картах любого размера.
 */
export const UNITS_PER_MAP_SIDE = 100

export const TABLE_MARGIN_X = 25
export const TABLE_MARGIN_Y = 19
export const ROOM_MARGIN_X = 78
export const ROOM_MARGIN_Y = 62
export const PAPER_MARGIN = 0.9

// На очень широких картах между лампой и письмом мало места для броска.
export function dicePosition(tw: number, th: number) {
  return th > 24
    ? { x: -tw + TABLE_MARGIN_X / 2, y: 0 }
    : { x: -tw * 0.46, y: -th + TABLE_MARGIN_Y / 2 }
}

export type Wood = { base: string; planks: number; seed: number }

export const TABLE_WOOD: Wood = { base: '#6b4427', planks: 5, seed: 7 }
export const FLOOR_WOOD: Wood = { base: '#3d2a1c', planks: 8, seed: 23 }

export const BOOK_COLORS = ['#6e2b28', '#2f4a3a', '#2c3c58', '#7a5a2c', '#4b3350', '#5c4a3a']

export function isTableInteriorEnabled(): boolean {
  return Boolean(window.CLIENT_SETTINGS?.[CLIENT_SETTING_KEYS.SHOW_TABLE_INTERIOR])
}

/** Детерминированный генератор: узор не должен меняться между перерисовками. */
export function createRandom(seed: number) {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return s / 2147483647
  }
}

/** Бесшовный квадратный тайл с досками. */
export function buildWoodTile(
  wood: Wood,
  size: number,
  color: (hex: string, alpha?: number) => string,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const random = createRandom(wood.seed)

  ctx.fillStyle = color(wood.base)
  ctx.fillRect(0, 0, size, size)

  const plankHeight = size / wood.planks
  for (let plank = 0; plank < wood.planks; plank += 1) {
    const top = plank * plankHeight
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, top, size, plankHeight)
    ctx.clip()

    ctx.fillStyle = color(random() > 0.5 ? '#000000' : '#c08a55', random() * 0.14)
    ctx.fillRect(0, top, size, plankHeight)

    // Целое число периодов на тайл, иначе на стыке волокна разойдутся.
    const phase = random() * Math.PI * 2
    const periods = 1 + Math.floor(random() * 2)
    for (let i = 0; i < 34; i += 1) {
      const y = top + random() * plankHeight
      const amplitude = 2 + random() * 5
      ctx.strokeStyle = color(random() > 0.35 ? '#1a0d05' : '#c99a66', 0.06 + random() * 0.16)
      ctx.lineWidth = 0.8 + random() * 2.2
      ctx.beginPath()
      for (let x = 0; x <= size; x += 16) {
        const t = (x / size) * Math.PI * 2
        const offset = Math.sin(t * periods + phase) + Math.sin(t * 3 + phase * 2) * 0.35
        ctx.lineTo(x, y + offset * amplitude)
      }
      ctx.stroke()
    }

    ctx.fillStyle = color('#120903', 0.7)
    ctx.fillRect(0, top, size, 3)
    ctx.fillRect(Math.floor(random() * (size - 3)), top, 3, plankHeight)
    ctx.restore()
  }
  return canvas
}

// Координаты привязаны к столу, чтобы при перемещении камеры бумаги оставались на месте.
export function drawCommandDesk(
  ctx: CanvasRenderingContext2D,
  tw: number,
  th: number,
  color: (hex: string, alpha?: number) => string,
) {
  ctx.save()
  const w = tw - TABLE_MARGIN_X + 6
  const h = th - TABLE_MARGIN_Y + 6
  const frame = (inset: number) => {
    ctx.beginPath()
    ctx.roundRect(-w + inset, -h + inset, 2 * (w - inset), 2 * (h - inset), 1.3)
  }
  for (const offset of [1, 0.6, 0.3]) {
    frame(-offset)
    ctx.fillStyle = color('#100804', 0.24)
    ctx.fill()
  }
  frame(0)
  const leather = ctx.createLinearGradient(-w, -h, w, h)
  leather.addColorStop(0, color('#36544a'))
  leather.addColorStop(0.5, color('#203c35'))
  leather.addColorStop(1, color('#122a28'))
  ctx.fillStyle = leather
  ctx.fill()
  ctx.strokeStyle = color('#d6ae65', 0.85)
  for (const inset of [0.65, 1.05, 2.6]) {
    frame(inset)
    ctx.lineWidth = inset === 1.05 ? 0.18 : 0.09
    ctx.stroke()
  }
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      ctx.save()
      ctx.translate(side * (w - 2.6), end * (h - 2.6))
      ctx.fillStyle = color('#203931')
      ctx.beginPath()
      ctx.arc(0, 0, 1.3, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = color('#dfbd78')
      for (let i = 0; i < 8; i++) {
        ctx.beginPath()
        ctx.moveTo(-0.24, 0)
        ctx.lineTo(0, i % 2 ? 0.87 : 1.6)
        ctx.lineTo(0.24, 0)
        ctx.fill()
        ctx.rotate(Math.PI / 4)
      }
      ctx.restore()
    }
    // Оставляем место для лампы, книг и предметов у коротких краёв.
    if (th > 42) {
      ctx.save()
      ctx.translate(side * (tw - 10.5), -th * 0.41)
      ctx.rotate(side * 0.13)
      drawDispatch(ctx, side > 0, color)
      ctx.restore()
    }
  }
  ctx.restore()
}

function drawDispatch(
  ctx: CanvasRenderingContext2D,
  sealed: boolean,
  color: (hex: string, alpha?: number) => string,
) {
  const paper = (shade: string) => {
    ctx.shadowColor = color('#100602', 0.6)
    ctx.shadowBlur = 0.4 * Math.hypot(ctx.getTransform().a, ctx.getTransform().b)
    ctx.fillStyle = color(shade)
    ctx.fillRect(-6, -4, 12, 8)
    ctx.shadowBlur = 0
    ctx.shadowColor = 'transparent'
  }
  ctx.save()
  ctx.translate(-0.5, 0.8)
  ctx.rotate(-0.22)
  paper('#c6ab7b')
  ctx.restore()
  paper('#e2cca0')
  if (sealed) {
    ctx.fillStyle = color('#f2dfb5')
    ctx.strokeStyle = color('#95724c')
    ctx.lineWidth = 0.12
    ctx.beginPath()
    ctx.moveTo(-6, -4)
    ctx.lineTo(0, 0.9)
    ctx.lineTo(6, -4)
    ctx.fill()
    ctx.stroke()
    for (const [radius, shade] of [
      [1.18, '#651a15'],
      [1, '#b33723'],
      [0.76, '#852119'],
    ] as const) {
      ctx.fillStyle = color(shade)
      ctx.beginPath()
      ctx.arc(0, 0.6, radius, 0, Math.PI * 2)
      ctx.fill()
    }
    return
  }
  const random = createRandom(138)
  ctx.fillStyle = color('#8d3625')
  ctx.fillRect(-4.9, -3, 4, 0.45)
  ctx.fillStyle = color('#493328', 0.8)
  for (let row = 0; row < 6; row++) {
    for (let x = -4.9; x < (row === 5 ? -1 : 3.5); ) {
      const length = 0.4 + random() * 1.4
      ctx.fillRect(x, -1.8 + row * 0.78, length, 0.15)
      x += length + 0.28
    }
  }
}
