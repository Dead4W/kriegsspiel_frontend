import type {PaintStroke} from "@/engine/types/paintTypes.ts";
import {Team} from "@/enums/teamKeys.ts";
import {isAdminOrSpectatorTeam} from "@/game/roomGuards.ts";

/**
 * Рисование по доскам, своя первой. Чужой ластик стирает только на своей
 * доске: игрок не видит рисунков судьи и не должен стирать их у него. Свой
 * ластик стирает всё, что было под ним, поэтому попадает на каждую доску.
 */
export function groupStrokesByBoard(strokes: PaintStroke[], viewer: Team): PaintStroke[][] {
  const isUmpireSide = isAdminOrSpectatorTeam(viewer)
  const own: PaintStroke[] = []
  const others = new Map<string, PaintStroke[]>()

  for (const stroke of strokes) {
    const { board } = stroke
    // Без доски — только что нарисованное здесь или сохранённое до их появления.
    if (board === undefined || (board === Team.ADMIN) === isUmpireSide) {
      own.push(stroke)
      if (stroke.mode === 'erase') {
        for (const other of others.values()) other.push(stroke)
      }
      continue
    }
    const other = others.get(board)
    if (other) other.push(stroke)
    else others.set(board, [stroke])
  }
  return [own, ...others.values()]
}
