/** Зелёный — всегда текущий игрок, поэтому в палитре других его нет. */
export const OWN_PLAYER_COLOR = '#4ade80'

const PLAYER_COLORS = [
  '#facc15', '#e879f9', '#22d3ee', '#fb923c', '#a78bfa',
  '#f472b6', '#f8fafc', '#d6a06a', '#93c5fd', '#fb7185',
] as const

const assigned = new Map<string, string>()

function hash(name: string): number {
  let result = 0
  for (const char of name) result = (result * 31 + char.codePointAt(0)!) >>> 0
  return result
}

/**
 * Цвет игрока: одинаковый для ника, рамки и выделения. Берётся по имени, чтобы
 * обычно совпадать у всех; занятый уступает следующему свободному, так что
 * повторы начинаются, только когда игроков больше, чем цветов.
 */
export function getPlayerColor(name: string): string {
  if (name === window.PLAYER?.name) return OWN_PLAYER_COLOR

  let color = assigned.get(name)
  if (!color) {
    const used = new Set(assigned.values())
    const start = hash(name) % PLAYER_COLORS.length
    const order = [...PLAYER_COLORS.slice(start), ...PLAYER_COLORS.slice(0, start)]
    color = order.find((candidate) => !used.has(candidate)) ?? order[0]!
    assigned.set(name, color)
  }
  return color
}
