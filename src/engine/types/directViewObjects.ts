import type { vec2 } from '@/engine/types.ts'
import type { unitTeam } from '@/engine/units/types.ts'

export type DirectViewObjectType = 'inaccuracy' | 'attack_line'

export type DirectViewInaccuracyObject = {
  type: 'inaccuracy'
  team: unitTeam
  seenRoomUserIds?: number[]
  data: {
    point: vec2
    radiusMeters: number
    /** Coarse fire intensity 0..1; missing when the umpire runs an older client. */
    intensity?: number
  }
}

export type DirectViewAttackLineObject = {
  type: 'attack_line'
  team: unitTeam
  seenRoomUserIds?: number[]
  data: {
    /** Stable while the same fire goes on. Never names a hidden shooter. */
    id?: string
    from: vec2
    to: vec2
    /** Coarse fire intensity 0..1; missing when the umpire runs an older client. */
    intensity?: number
    /** `from` is a visible shooter, not the edge of vision. */
    muzzle?: boolean
    /** `to` is the unit under fire, not the edge of vision. */
    impact?: boolean
  }
}

export type DirectViewObjectState = DirectViewInaccuracyObject | DirectViewAttackLineObject
