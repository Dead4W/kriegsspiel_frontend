import type {MoveFrame, vec2} from "@/engine/types.ts";

/**
 * Положение на записанной траектории через elapsed мс после её начала.
 * Общая для курсора и линейки, чтобы на экране они не расходились.
 */
export function samplePath(path: MoveFrame[], elapsed: number): vec2 | null {
  const next = path.findIndex((frame) => frame.t > elapsed)
  if (next === -1) return path[path.length - 1]?.pos ?? null
  if (next === 0) return path[0]!.pos

  const a = path[next - 1]!
  const b = path[next]!
  const progress = (elapsed - a.t) / (b.t - a.t)
  return {
    x: a.pos.x + (b.pos.x - a.pos.x) * progress,
    y: a.pos.y + (b.pos.y - a.pos.y) * progress,
  }
}

/**
 * Продолжает траекторию кадрами нового пакета, не отбрасывая непроигранные.
 * @param startedAt начало пакета на шкале траектории
 * @param playedUntil уже показанное раньше этого момента больше не нужно
 */
export function appendPath(
  path: MoveFrame[],
  frames: MoveFrame[],
  startedAt: number,
  playedUntil: number,
): MoveFrame[] {
  // Последний показанный кадр остаётся: от него идёт движение к следующему.
  const nextIndex = path.findIndex((frame) => frame.t > playedUntil)
  const result = path.slice(Math.max(0, (nextIndex === -1 ? path.length : nextIndex) - 1))
  for (const { t, pos } of frames) {
    // Date.now() целый, поэтому соседние пакеты могут перекрыться на миллисекунду.
    result.push({ t: Math.max(startedAt + t, result[result.length - 1]?.t ?? -Infinity), pos })
  }
  return result
}
