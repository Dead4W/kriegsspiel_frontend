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
