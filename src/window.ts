import type {RoomSettingKey} from "@/enums/roomSettingsKeys.ts";
import {world} from "@/engine";
import type {ClientSettingKey} from "@/enums/clientSettingsKeys.ts";
import type {PlayerInfo} from "@/enums/playerInfo.ts";
import type {RoomMatchSchedule} from "@/game/matchSchedule.ts";
import type {UnitLimitMode} from "@/game/unitLimits.ts";

type RoomSettingsWindowState = Partial<Record<RoomSettingKey, any>> & {
  teamBriefing?: Record<string, string>
  perTeamSettings?: Record<string, Record<string, unknown>>
  teamUnitLimits?: Record<string, Record<string, number | null>>
  unitLimitMode?: UnitLimitMode
  teamUnitPoints?: Record<string, number>
  unitCosts?: Record<string, number>
  activeZones?: unknown[]
}

declare global {
  interface Window {
    __BOT_NODE_WINDOW__?: boolean
    __UMP_NODE_WINDOW__?: boolean
    env: Record<string, string | undefined>
    ROOM_SETTINGS: RoomSettingsWindowState
    ROOM_PARAMS: Record<string, any>
    CLIENT_SETTINGS: Partial<Record<ClientSettingKey, any>>
    CLIENT_ID: string
    ROOM_WORLD: world,
    INPUT: {
      IGNORE_DRAG: boolean,
      IGNORE_UNIT_INTERACTION: boolean,
    }
    PLAYER: PlayerInfo;
    ROOM_KEYS: {
      admin_key: string,
      red_key: string,
      blue_key: string,
    }
    RESOURCEPACK: any
    ROOM_MATCH?: RoomMatchSchedule
  }
}
