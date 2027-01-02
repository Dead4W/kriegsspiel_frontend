import type { world } from '@/engine/world/world'
import type { vec2 } from '@/engine/types'
import { add, centerOf, rotateVec2 } from '@/engine/math'
import { getFormationDraft } from '@/engine/2d/input/formationDraft'
import {
  getUnitsEligibleForDirectViewOrder,
  isPlayerDirectViewOrderContext,
} from '@/engine/units/directViewOrderRules'
import { canWriteGameState, isAdminTeam, isWarStage } from '@/game/roomGuards'
import { canPlayerMutateUnit } from '@/game/planningSpawns'

const HANDLE_RADIUS_PX = 16
const HANDLE_GAP_PX = 50
const HANDLE_COLOR = '#3cff00'

export type RotationHandle = {
  /** The point the formation turns around */
  center: vec2
  pos: vec2
  radius: number
}

function getSelectedFormation(w: world): vec2[] {
  const selected = w.units.getSelected()
  if (isPlayerDirectViewOrderContext()) {
    const eligible = getUnitsEligibleForDirectViewOrder(selected)
    if (eligible.length) return eligible.map((unit) => unit.pos)
  }
  // The umpire's order is added to the queue, so it turns the planned formation.
  const isOrderedByUmpire = isAdminTeam() && isWarStage()
  return selected
    .filter((unit) => canPlayerMutateUnit(unit))
    .map((unit) => (isOrderedByUmpire && unit.futureSelected && unit.futurePos) || unit.pos)
}

/**
 * The knob above a selected group, or above the ghosts of the order being
 * prepared. `turn` keeps it under the cursor while units are turned directly.
 */
export function getRotationHandle(w: world, turn = 0): RotationHandle | null {
  if (!canWriteGameState()) return null

  const draft = getFormationDraft()
  const isOtherOrderOpen = !draft && document.querySelector('.orders-root > [class^="order-"]')
  if (isOtherOrderOpen) return null

  const points = draft?.ghosts ?? getSelectedFormation(w)
  // A lone unit has no formation, it gets the knob only once it is being ordered.
  if (points.length < (draft ? 1 : 2)) return null

  const center = draft?.center ?? centerOf(points)
  const reach = Math.max(...points.map((point) => Math.hypot(point.x - center.x, point.y - center.y)))
  const arm = { x: 0, y: -(reach + HANDLE_GAP_PX / w.camera.zoom) }
  return {
    center,
    pos: add(center, rotateVec2(arm, draft?.rotation ?? turn)),
    radius: HANDLE_RADIUS_PX / w.camera.zoom,
  }
}

export function isRotationHandleHit(handle: RotationHandle, pos: vec2): boolean {
  return Math.hypot(pos.x - handle.pos.x, pos.y - handle.pos.y) <= handle.radius * 1.25
}

export function drawRotationHandle(w: world, handle: RotationHandle | null) {
  if (!handle) {
    w.overlay.clear('rotation')
    return
  }
  const px = 1 / w.camera.zoom
  w.overlay.set('rotation', [
    {
      type: 'line',
      from: handle.center,
      to: handle.pos,
      color: 'rgba(60,255,0,0.5)',
      width: 1.5 * px,
      dash: [4 * px, 4 * px],
    },
    {
      type: 'circle',
      center: handle.pos,
      radius: handle.radius,
      color: '#020617',
      strokeColor: HANDLE_COLOR,
      strokeWidth: 2 * px,
    },
    { type: 'text', pos: handle.pos, text: '↻', size: 24 * px, color: HANDLE_COLOR },
  ])
}
