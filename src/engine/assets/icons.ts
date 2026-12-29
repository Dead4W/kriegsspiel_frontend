import { resolveResourcePackUrl } from '@/engine/assets/resourcepack'

export const AUTO_ATTACK_ICON = '/assets/icons/unit/auto_attack.svg'
export const ATTACK_ICON = '/assets/icons/unit/attack.svg'
export const SUPPRESSION_ICON = '/assets/icons/unit/suppression.svg'
export const DIRECT_VIEW_ICON = '/assets/icons/unit/direct_view.svg'
/** The general does not see the unit himself, only through a chain of other units. */
export const DIRECT_VIEW_CHAIN_ICON = '/assets/icons/unit/direct_view_chain.svg'
export const RETREAT_ICON = '/assets/icons/unit/retreat.svg'
export const DEFAULT_FORMATION_ICON = '/assets/icons/formation/default.svg'
export const TERRAIN_ICON = '/assets/icons/env/terrain.svg'

/** Icons drawn above units on the map. */
export const UNIT_STATE_ICONS = [
  AUTO_ATTACK_ICON,
  SUPPRESSION_ICON,
  DIRECT_VIEW_ICON,
  DIRECT_VIEW_CHAIN_ICON,
  RETREAT_ICON,
]

const IMAGE_ICON_RE = /^data:image\/|\.(svg|png|webp|jpe?g|gif)([?#].*)?$/i

/** URL of an image icon, or null when the icon is plain text such as an emoji. */
export function getIconUrl(icon: string): string | null {
  const value = icon.trim()
  return IMAGE_ICON_RE.test(value) ? resolveResourcePackUrl(value) : null
}
