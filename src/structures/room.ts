import type { uuid } from '@/engine'
import type { Team } from '@/enums/teamKeys'
import type { RoomSettingKey } from '@/enums/roomSettingsKeys'
import type { RoomGameStage } from '@/enums/roomStage'
import type { Weather } from '@/engine/resourcePack/weather'

export type RoomMapUser = {
  id: number
  name: string
}

export type RoomMapInfo = {
  room_map_id: number
  team: Team
  user: RoomMapUser | null
}

export type RoomData = {
  uuid: uuid
  team: Team
  stage?: RoomGameStage
  name: string
  weather?: Weather
  ingame_time?: string
  blueWin?: number
  redWin?: number
  blueResult?: Record<string, string>
  redResult?: Record<string, string>
  admin_id: number
  is_bot?: boolean
  created_at?: string
  war_started_at?: string | null
  war_start_after_s?: number
  war_end_after_s?: number
  human_disconnect_end_s?: number
  options: Record<RoomSettingKey, any>
  params?: Record<string, any>
  resource_pack_id?: number | null
  resource_pack_public_id?: string | null
  resource_pack_url?: string | null
  room_maps?: RoomMapInfo[]

  // ADMIN VALUES
  admin_key?: string
  red_key?: string
  blue_key?: string
}

