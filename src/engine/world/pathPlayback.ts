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
