const CLIENT_SETTINGS_STORAGE_KEY = 'clientSettings';

export const CLIENT_SETTING_KEYS = {
  // TEST: 'test',

  // Инверсия canvas (Тёмная тема)
  DARK_THEME: 'darkTheme',

  // HARD MODE (для админа: drag юнитов = приказ, а не перенос)
  HARD_MODE: 'hardMode',

  // Громкость звука
  SOUND_VOLUME: 'soundVolume',

  // Показывать имя юнита в label
  SHOW_UNIT_LABELS: 'showUnitLabels',

  // Показывать тип юнита в label
  SHOW_UNIT_LABEL_TYPE: 'showUnitLabelType',

  // Прозрачность юнита
  OPACITY_UNIT: 'opacityUnit',

  // Показывать команды юнита
  SHOW_UNIT_COMMANDS: 'showUnitCommands',

  // Показывать команды только у выделенных юнитов
  SHOW_UNIT_COMMANDS_ONLY_SELECTED: 'showUnitCommandsOnlySelected',

  // Анимация стрельбы на 2D карте (выключено: стрелки и круги)
  SHOW_ATTACK_ANIMATION: 'showAttackAnimation',

  // Прозрачность команд юнита
  OPACITY_COMMANDS: 'opacityCommands',

  // Размер юнита
  SIZE_UNIT: 'sizeUnit',

  // Skip rendering units layer
  HIDE_UNITS_LAYER: 'hideUnitsLayer',

  // Показывать HP юнита на карте
  SHOW_HP_UNIT_ON_MAP: 'showHpUnitOnMap',

  // Показывать область видимости юнита
  SHOW_UNIT_VISION: 'showUnitVision',

  // Показывать область видимости юнита с учетом леса
  SHOW_UNIT_VISION_ONLY_SELECTED: 'showUnitVisionOnlySelected',

  // Показывать область видимости юнита с учетом леса
  SHOW_UNIT_VISION_FOREST_RAYCAST: 'showUnitVisionForestRaycast',

  // Иконки модификатора над юнитом
  SHOW_UNIT_MODIFICATORS: 'showUnitModificators',

  // Показывать координатную сетку на карте
  SHOW_GRID: 'showGrid',

  // Стол и кабинет вокруг карты (2D и 3D)
  SHOW_TABLE_INTERIOR: 'showTableInterior',

  // Показать карту лесов
  SHOW_FOREST_MAP: 'showForestMap',

  // Показать карту объектов
  SHOW_OBJECT_MAP: 'showObjectMap',

  // Показать карту высот
  SHOW_HEIGHT_MAP: 'showHeightMap',

  // Размеры чата
  CHAT_HEIGHT: 'chatHeight',
  CHAT_WIDTH: 'chatWidth',
  CHAT_TEXT_SIZE: 'chatTextSize',

  // Weather shaders
  SHOW_WEATHER_SHADERS: 'showWeatherShaders',

  // Performance debug
  ENABLE_PERFORMANCE_DEBUG: 'enablePerformanceDebug',

  // Show unit detail
  SHOW_UNIT_DETAIL: 'showUnitDetail',

  // Debug mode
  DEBUG_MODE: 'debugMode',

  // Last room id where camera state was saved
  LAST_ROOM_ID: 'lastRoomId',

  // Last saved camera state (world coordinates + zoom)
  LAST_CAMERA_POS_X: 'lastCameraPosX',
  LAST_CAMERA_POS_Y: 'lastCameraPosY',
  LAST_CAMERA_ZOOM: 'lastCameraZoom',

  // Smart route building along roads
  MOVE_SMART_PATH: 'moveSmartPath',

} as const

export type ClientSettingKey =
  typeof CLIENT_SETTING_KEYS[keyof typeof CLIENT_SETTING_KEYS]

function serializeClientSettings(
  settings: Partial<Record<ClientSettingKey, any>>
): string {
  const persisted = { ...settings }
  delete persisted[CLIENT_SETTING_KEYS.ENABLE_PERFORMANCE_DEBUG]
  return JSON.stringify(persisted)
}

// Load client settings
function loadClientSettings(): Partial<Record<ClientSettingKey, any>> {
  try {
    const defaults = getDefaultSettings()
    const raw = localStorage.getItem(CLIENT_SETTINGS_STORAGE_KEY)

    if (!raw) {
      localStorage.setItem(
        CLIENT_SETTINGS_STORAGE_KEY,
        serializeClientSettings(defaults)
      )
      return { ...defaults }
    }

    const parsed = JSON.parse(raw)
    if (typeof parsed !== 'object' || !parsed) {
      return { ...defaults }
    }

    // merge: saved values override defaults
    const merged = {
      ...defaults,
      ...parsed,
    }
    merged[CLIENT_SETTING_KEYS.ENABLE_PERFORMANCE_DEBUG] = false

    // Drop deprecated renderer/camera3d keys from persisted storage.
    delete (merged as Record<string, unknown>).renderBackend
    delete (merged as Record<string, unknown>).lastRoomId3d
    delete (merged as Record<string, unknown>).lastCamera3dPosX
    delete (merged as Record<string, unknown>).lastCamera3dPosY
    delete (merged as Record<string, unknown>).lastCamera3dPosZ
    delete (merged as Record<string, unknown>).lastCamera3dYaw
    delete (merged as Record<string, unknown>).lastCamera3dPitch

    // optional: persist merged config (useful when new keys were added)
    localStorage.setItem(
      CLIENT_SETTINGS_STORAGE_KEY,
      serializeClientSettings(merged)
    )

    return merged
  } catch {
    return { ...getDefaultSettings() }
  }
}

function getDefaultSettings(): Partial<Record<ClientSettingKey, any>> {
  return {
    [CLIENT_SETTING_KEYS.DARK_THEME]: false,
    [CLIENT_SETTING_KEYS.HARD_MODE]: false,
    [CLIENT_SETTING_KEYS.SOUND_VOLUME]: 0.3,
    [CLIENT_SETTING_KEYS.SHOW_UNIT_LABELS]: true,
    [CLIENT_SETTING_KEYS.SHOW_UNIT_LABEL_TYPE]: false,
    [CLIENT_SETTING_KEYS.OPACITY_UNIT]: 0.8,
    [CLIENT_SETTING_KEYS.SHOW_UNIT_COMMANDS]: true,
    [CLIENT_SETTING_KEYS.SHOW_UNIT_COMMANDS_ONLY_SELECTED]: false,
    [CLIENT_SETTING_KEYS.SHOW_ATTACK_ANIMATION]: true,
    [CLIENT_SETTING_KEYS.OPACITY_COMMANDS]: 0.8,
    [CLIENT_SETTING_KEYS.SIZE_UNIT]: 1,
    [CLIENT_SETTING_KEYS.HIDE_UNITS_LAYER]: false,
    [CLIENT_SETTING_KEYS.SHOW_HP_UNIT_ON_MAP]: true,
    [CLIENT_SETTING_KEYS.SHOW_UNIT_VISION]: true,
    [CLIENT_SETTING_KEYS.SHOW_UNIT_VISION_ONLY_SELECTED]: false,
    [CLIENT_SETTING_KEYS.SHOW_UNIT_VISION_FOREST_RAYCAST]: true,
    [CLIENT_SETTING_KEYS.SHOW_UNIT_MODIFICATORS]: true,
    [CLIENT_SETTING_KEYS.SHOW_GRID]: true,
    [CLIENT_SETTING_KEYS.SHOW_TABLE_INTERIOR]: true,
    [CLIENT_SETTING_KEYS.SHOW_FOREST_MAP]: false,
    [CLIENT_SETTING_KEYS.SHOW_OBJECT_MAP]: false,
    [CLIENT_SETTING_KEYS.SHOW_HEIGHT_MAP]: false,
    [CLIENT_SETTING_KEYS.SHOW_WEATHER_SHADERS]: false,
    [CLIENT_SETTING_KEYS.CHAT_HEIGHT]: null,
    [CLIENT_SETTING_KEYS.CHAT_WIDTH]: null,
    [CLIENT_SETTING_KEYS.CHAT_TEXT_SIZE]: 15,
    [CLIENT_SETTING_KEYS.ENABLE_PERFORMANCE_DEBUG]: false,
    [CLIENT_SETTING_KEYS.SHOW_UNIT_DETAIL]: true,
    [CLIENT_SETTING_KEYS.DEBUG_MODE]: false,
    [CLIENT_SETTING_KEYS.LAST_ROOM_ID]: null,
    [CLIENT_SETTING_KEYS.LAST_CAMERA_POS_X]: null,
    [CLIENT_SETTING_KEYS.LAST_CAMERA_POS_Y]: null,
    [CLIENT_SETTING_KEYS.LAST_CAMERA_ZOOM]: null,
    [CLIENT_SETTING_KEYS.MOVE_SMART_PATH]: false,
  };
}

// Observer
export function createClientSettings() {
  const initial = loadClientSettings();

  let saveTimer: number | null = null
  const save = () => {
    if (saveTimer != null) return
    saveTimer = window.setTimeout(() => {
      localStorage.setItem(
        CLIENT_SETTINGS_STORAGE_KEY,
        serializeClientSettings(window.CLIENT_SETTINGS)
      )
      saveTimer = null
    }, 1000)
  }

  return new Proxy(initial, {
    set(target, prop: ClientSettingKey, value) {
      if (Object.is(target[prop], value)) return true
      target[prop] = value;
      window.ROOM_WORLD.events.emit('changed', {reason: 'clientSettings'});
      save()
      return true
    },
    deleteProperty(target, prop: ClientSettingKey) {
      delete target[prop]
      window.ROOM_WORLD.events.emit('changed', {reason: 'clientSettings'});
      save()
      return true
    },
  })
}
