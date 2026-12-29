/**
 * Rooms and saved resource packs keep a copy of the default pack made before it had
 * SVG icons. Each entry is [old default icon, new icon]. Only the exact old default is
 * replaced, so an icon chosen by the pack's author stays.
 */
type LegacyIcons = Record<string, [legacy: string, current: string]>

export const LEGACY_FORMATION_ICONS: LegacyIcons = {
  column: ['C', '/assets/icons/formation/column.svg'],
  springing: ['S', '/assets/icons/formation/springing.svg'],
  kneelingVolley: ['K', '/assets/icons/formation/kneeling_volley.svg'],
  forceWalking: ['F', '/assets/icons/formation/forced_march.svg'],
  onHorse: ['H', '/assets/icons/formation/on_horse.svg'],
}

export const LEGACY_ENVIRONMENT_ICONS: LegacyIcons = {
  on_road: ['👣', '/assets/icons/env/road.svg'],
  on_good_road: ['🛣️', '/assets/icons/env/good_road.svg'],
  in_forest: ['🌲', '/assets/icons/env/forest.svg'],
  in_field: ['🌾', '/assets/icons/env/field.svg'],
  in_plain_field: ['🚜', '/assets/icons/env/plowed_field.svg'],
  in_soft_field: ['🟤', '/assets/icons/env/soft_ground.svg'],
  in_swamp_or_dirty: ['💩', '/assets/icons/env/swamp.svg'],
  in_house: ['🏢', '/assets/icons/env/house.svg'],
  in_cover_house: ['🧱', '/assets/icons/env/fortified_house.svg'],
  in_brench: ['🚧', '/assets/icons/env/fence.svg'],
  in_cover_trenches: ['🪜', '/assets/icons/env/trenches.svg'],
  in_water: ['🌊', '/assets/icons/env/water.svg'],
}

export function upgradeLegacyIcon(icons: LegacyIcons, id: string, icon: string): string {
  const entry = icons[id]
  return entry?.[0] === icon.trim() ? entry[1] : icon
}
