import type { MoveFrame, vec2 } from "@/engine/types.ts"
import type { unitstate } from "@/engine/units/types.ts"

/**
 * Headless bots have no render loop, so `syncRemoteMoveFrames` never runs.
 * Interpolation must not hold their board at the last drawn point.
 */
export function isHeadlessClient(): boolean {
  return Boolean(window.__BOT_NODE_WINDOW__ || window.__UMP_NODE_WINDOW__)
}

export function shouldInterpolateRemoteUnitMoves(): boolean {
  return !isHeadlessClient()
}

export type PreparedRemoteUnitUpdate = {
  state: unitstate
  queueFrames: MoveFrame[] | undefined
}

/**
 * A packet's `pos` is where the sender already stands. Frames are only a
 * path for a screen to walk there. Without a renderer the destination is
 * applied at once, or a later dirty flush would republish the spawn point.
 */
export function prepareIncomingUnitUpdate(
  incoming: unitstate,
  frames: MoveFrame[] | undefined,
  existingPos: vec2 | undefined,
  options?: { missingPos?: vec2 },
): PreparedRemoteUnitUpdate {
  const state = { ...incoming }
  if (!shouldInterpolateRemoteUnitMoves() || !frames?.length) {
    return { state, queueFrames: undefined }
  }

  if (existingPos) {
    state.pos = { ...existingPos }
  } else if (options?.missingPos) {
    state.pos = { ...options.missingPos }
  }

  return { state, queueFrames: frames }
}
