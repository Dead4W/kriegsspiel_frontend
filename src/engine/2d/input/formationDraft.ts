import type { vec2 } from '@/engine/types'

/**
 * The formation order being prepared and not confirmed yet. The order panel
 * publishes it so that its ghosts can be grabbed on the map.
 */
export type FormationDraft = {
  center: vec2
  /** Turn of the whole formation against its current shape, radians */
  rotation: number
  ghosts: vec2[]
}

let draft: FormationDraft | null = null

export function setFormationDraft(next: FormationDraft | null) {
  draft = next
}

export function getFormationDraft(): FormationDraft | null {
  return draft
}

export function pickFormationDraft(pos: vec2, radius: number): FormationDraft | null {
  const isHit = draft?.ghosts.some((ghost) => Math.hypot(ghost.x - pos.x, ghost.y - pos.y) <= radius)
  return isHit ? draft : null
}
