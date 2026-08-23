import { describe, expect, it } from 'vitest'
import { ROOM_SETTING_KEYS } from '@/enums/roomSettingsKeys'
import {
  createDefaultRoomSettings,
  isRoomSettingVisible,
  ROOM_SETTINGS,
  visibleRoomSettings,
} from '@/game/roomSettings'

describe('shared planning room setting', () => {
  it('depends on personal player maps and is hidden until they are on', () => {
    const setting = ROOM_SETTINGS.find(
      (item) => item.key === ROOM_SETTING_KEYS.SHARED_PLANNING_ROOM,
    )

    expect(setting?.dependsOn).toBe(ROOM_SETTING_KEYS.IS_PLAYER_ROOM_MAP)
    expect(setting?.default).toBe(true)
    expect(isRoomSettingVisible(setting!, {
      [ROOM_SETTING_KEYS.IS_PLAYER_ROOM_MAP]: false,
    })).toBe(false)
    expect(isRoomSettingVisible(setting!, {
      [ROOM_SETTING_KEYS.IS_PLAYER_ROOM_MAP]: true,
    })).toBe(true)
  })

  it('is omitted from the create-room list until personal maps are enabled', () => {
    const defaults = createDefaultRoomSettings()
    const hidden = visibleRoomSettings({
      ...defaults,
      [ROOM_SETTING_KEYS.IS_PLAYER_ROOM_MAP]: false,
    }).map((setting) => setting.key)
    const shown = visibleRoomSettings({
      ...defaults,
      [ROOM_SETTING_KEYS.IS_PLAYER_ROOM_MAP]: true,
    }).map((setting) => setting.key)

    expect(hidden).not.toContain(ROOM_SETTING_KEYS.SHARED_PLANNING_ROOM)
    expect(shown).toContain(ROOM_SETTING_KEYS.SHARED_PLANNING_ROOM)
  })
})
