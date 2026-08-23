import { beforeEach, describe, expect, it } from 'vitest'
import { RoomGameStage } from '@/enums/roomStage'
import { ROOM_SETTING_KEYS } from '@/enums/roomSettingsKeys'
import { isSharedPlanningRoomEnabled } from '@/game/roomGuards'

describe('isSharedPlanningRoomEnabled', () => {
  beforeEach(() => {
    window.ROOM_SETTINGS = {} as unknown as typeof window.ROOM_SETTINGS
    window.ROOM_WORLD = { stage: RoomGameStage.PLANNING } as unknown as typeof window.ROOM_WORLD
  })

  it('is on only for personal maps during planning', () => {
    window.ROOM_SETTINGS[ROOM_SETTING_KEYS.IS_PLAYER_ROOM_MAP] = true
    window.ROOM_SETTINGS[ROOM_SETTING_KEYS.SHARED_PLANNING_ROOM] = true

    expect(isSharedPlanningRoomEnabled()).toBe(true)

    window.ROOM_WORLD = { stage: RoomGameStage.WAR } as unknown as typeof window.ROOM_WORLD
    expect(isSharedPlanningRoomEnabled()).toBe(false)
  })

  it('stays off when either setting is missing', () => {
    window.ROOM_SETTINGS[ROOM_SETTING_KEYS.IS_PLAYER_ROOM_MAP] = true
    expect(isSharedPlanningRoomEnabled()).toBe(false)

    window.ROOM_SETTINGS[ROOM_SETTING_KEYS.SHARED_PLANNING_ROOM] = true
    window.ROOM_SETTINGS[ROOM_SETTING_KEYS.IS_PLAYER_ROOM_MAP] = false
    expect(isSharedPlanningRoomEnabled()).toBe(false)
  })
})
