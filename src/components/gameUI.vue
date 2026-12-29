<script setup lang="ts">
import {computed, nextTick, onMounted, onUnmounted, ref, watch} from 'vue'
import SpawnTool from '@/components/tools/SpawnTool.vue'
import RulerTool from '@/components/tools/RulerTool.vue'
import {useI18n} from 'vue-i18n'
import SelectionPanel from "@/components/SelectionPanel.vue";
import ClientSettingsPanel from "@/components/ClientSettingsPanel.vue";
import KringChat from "@/components/KringChat.vue";
import TurnTimer from "@/components/TurnTimer.vue";
import {Team} from "@/enums/teamKeys.ts";
import AdminTool from "@/components/tools/AdminTool.vue";
import ForcesBar from "@/components/ForcesBar.vue";
import NotificationsPanel from "@/components/NotificationsPanel.vue";
import DemoTool from "@/components/tools/DemoTool.vue";
import {RoomGameStage} from "@/enums/roomStage.ts";
import HelpPanel from "@/components/tools/HelpPanel.vue";
import WeatherControl from "@/components/WeatherControl.vue";
import PaintTool from "@/components/tools/PaintTool.vue";
import HotkeyTag from '@/components/ui/HotkeyTag.vue'
import {CLIENT_SETTING_KEYS} from "@/enums/clientSettingsKeys.ts";
import PlanningEntryModal from '@/components/PlanningEntryModal.vue'
import EndGameModal from '@/components/EndGameModal.vue'
import ChartTool from '@/components/tools/ChartTool.vue'
import {
  canWriteGameState,
  isAdminTeam,
  isAdminOrSpectatorTeam,
  isRedOrBlueTeam,
  isWeatherModifiersEnabled,
} from "@/game/roomGuards.ts";
import { canPlayerMutateUnit } from "@/game/planningSpawns.ts";

const { t } = useI18n()
const props = defineProps<{
  is3dMode?: boolean
}>()

enum Tools {
  SPAWN = 'spawn',
  RULER = 'ruler',
  PAINT = 'paint',
  ADMIN = 'admin',
  CHART = 'chart',
  HELP = 'help',
  BRIEFING = 'briefing',
}

const activeTool = ref<Tools | null>(null)

const world = ref(window.ROOM_WORLD)
const isEnd = ref(false)
const isWar = ref(false)
const hideUnitsLayer = ref(!!window.CLIENT_SETTINGS[CLIENT_SETTING_KEYS.HIDE_UNITS_LAYER])
const isPlanningEntryModalVisible = ref(false)
const planningEntryModalClosed = ref(false)
const isEndGameModalVisible = ref(false)
const endGameModalClosed = ref(false)
const endGameResults = ref<{
  blueWin?: number
  redWin?: number
  blueResult?: Record<string, string>
  redResult?: Record<string, string>
}>({})

function readDescriptions(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object') return undefined
  const descriptions = Object.entries(value as Record<string, unknown>)
    .filter(([, description]) => typeof description === 'string' && description.trim())
  return descriptions.length ? Object.fromEntries(descriptions) as Record<string, string> : undefined
}

function readEndGameResults() {
  const source = {
    ...(window.ROOM_SETTINGS as Record<string, unknown>),
    ...(window.ROOM_PARAMS as Record<string, unknown>),
  }
  return {
    blueWin: typeof source.blueWin === 'number' ? source.blueWin : undefined,
    redWin: typeof source.redWin === 'number' ? source.redWin : undefined,
    blueResult: readDescriptions(source.blueResult),
    redResult: readDescriptions(source.redResult),
  }
}

const playerTeam = computed<Team | null>(() => window.PLAYER?.team ?? null)
const playerTeamForModal = computed<Team.RED | Team.BLUE | null>(() => {
  if (playerTeam.value === Team.RED || playerTeam.value === Team.BLUE) {
    return playerTeam.value
  }
  return null
})

const shiftHeld = ref(false)

function toggleHardMove(e: MouseEvent) {
  e.preventDefault()
  e.stopPropagation()
}

function toggleHideUnitsLayer(e: MouseEvent) {
  e.preventDefault()
  e.stopPropagation()
  const value = !window.CLIENT_SETTINGS[CLIENT_SETTING_KEYS.HIDE_UNITS_LAYER]
  window.CLIENT_SETTINGS[CLIENT_SETTING_KEYS.HIDE_UNITS_LAYER] = value
  hideUnitsLayer.value = !!value
}

function toggle(e: MouseEvent, tool: Tools) {
  e.preventDefault()
  e.stopPropagation()
  if (!canWriteGameState() && (tool === Tools.SPAWN || tool === Tools.PAINT)) return
  activeTool.value = activeTool.value === tool ? null : tool
}

const ROTATE_STEP = Math.PI / 32

function onKeydown(e: KeyboardEvent) {
  nextTick();
  shiftHeld.value = e.shiftKey
  const hasSystemModifier = e.ctrlKey || e.metaKey || e.altKey

  // Shift+Q / Shift+E — rotate selected unit angle (only when exactly one selected)
  if (
    canWriteGameState()
    && !hasSystemModifier
    && e.shiftKey
    && (e.code === 'KeyQ' || e.code === 'KeyE')
  ) {
      const selected = window.ROOM_WORLD?.units.getSelected() ?? []
    if (selected.length === 1) {
      const u = selected[0]!
      if (!canPlayerMutateUnit(u)) return
      const delta = e.code === 'KeyQ' ? -ROTATE_STEP : ROTATE_STEP
      let a = u.angle + delta
      const tau = Math.PI * 2
      u.angle = ((a % tau) + tau) % tau
      u.setDirty()
      window.ROOM_WORLD.events.emit('changed', { reason: 'unit' })
      e.preventDefault()
      e.stopPropagation()
    }
  } else if (e.key === 'Escape') {
    activeTool.value = null
  } else if (!hasSystemModifier && e.code === 'KeyV') {
    activeTool.value = activeTool.value === Tools.RULER ? null : Tools.RULER
  }
}

function onKeyup(e: KeyboardEvent) {
  shiftHeld.value = e.shiftKey
}

function close() {
  activeTool.value = null
}

watch(
  () => props.is3dMode,
  (is3dMode) => {
    if (!is3dMode) return
    if (
      activeTool.value === Tools.SPAWN
      || activeTool.value === Tools.RULER
      || activeTool.value === Tools.PAINT
    ) {
      activeTool.value = null
    }
  }
)

function closePlanningEntryModal() {
  planningEntryModalClosed.value = true
  isPlanningEntryModalVisible.value = false
  if (activeTool.value === Tools.BRIEFING) activeTool.value = null
}

function syncPlanningEntryModalState() {
  const shouldDisplay =
    isRedOrBlueTeam()
    && world.value.stage === RoomGameStage.PLANNING

  if (!shouldDisplay) {
    isPlanningEntryModalVisible.value = false
    return
  }

  if (!planningEntryModalClosed.value) {
    isPlanningEntryModalVisible.value = true
  }
}

function closeEndGameModal() {
  endGameModalClosed.value = true
  isEndGameModalVisible.value = false
}

function syncEndGameModalState() {
  const shouldDisplay =
    isRedOrBlueTeam()
    && world.value.stage === RoomGameStage.END
  if (!shouldDisplay) {
    isEndGameModalVisible.value = false
    if (world.value.stage !== RoomGameStage.END) {
      endGameModalClosed.value = false
    }
    return
  }
  if (!endGameModalClosed.value) {
    isEndGameModalVisible.value = true
  }
}

function sync() {
  world.value = window.ROOM_WORLD
  isEnd.value = world.value.stage === RoomGameStage.END
  isWar.value = world.value.stage === RoomGameStage.WAR
  hideUnitsLayer.value = !!window.CLIENT_SETTINGS[CLIENT_SETTING_KEYS.HIDE_UNITS_LAYER]
  endGameResults.value = readEndGameResults()
  syncPlanningEntryModalState()
  syncEndGameModalState()
}

onMounted(() => {
  window.ROOM_WORLD.events.on('changed', sync)
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('keyup', onKeyup)
  sync()
})
onUnmounted(() => {
  window.ROOM_WORLD.events.off('changed', sync)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('keyup', onKeyup)
})
</script>

<template>
  <div class="krig-ui">
    <PlanningEntryModal
      v-if="(isPlanningEntryModalVisible || activeTool === Tools.BRIEFING) && playerTeamForModal"
      :team="playerTeamForModal"
      :title="isPlanningEntryModalVisible ? undefined : t('planningEntryModal.briefing')"
      @close="closePlanningEntryModal"
    />
    <EndGameModal
      v-if="isEndGameModalVisible && playerTeamForModal"
      :team="playerTeamForModal"
      :results="endGameResults"
      @close="closeEndGameModal"
    />

    <ForcesBar v-if="isAdminOrSpectatorTeam()"/>

    <div v-if="!isEnd || !isAdminTeam()" class="top-bar no-select">
      <TurnTimer />
      <WeatherControl class="weather-under" v-if="isAdminTeam() && isWeatherModifiersEnabled() && !isEnd" />
    </div>

    <!-- Панель инструментов -->
    <div class="toolbar no-select">
      <button
        v-if="isAdminTeam() && isWar && !props.is3dMode"
        :class="{ active: shiftHeld }"
        @pointerdown.stop.prevent
        @click="toggleHardMove"
        :title="`${t('tools.hard_move_description')}\n(${t('hotkey')}: Shift)`"
      >
        🕹️ {{ t('tools.hard_move') }}
        <HotkeyTag key-label="Shift" />
      </button>

      <button
        v-if="isAdminOrSpectatorTeam()"
        :class="{ active: activeTool === Tools.ADMIN }"
        @pointerdown.stop.prevent
        @click="toggle($event, Tools.ADMIN)"
      >
        🛡️
      </button>

      <button
        v-if="isAdminOrSpectatorTeam()"
        :class="{ active: activeTool === Tools.CHART }"
        @pointerdown.stop.prevent
        @click="toggle($event, Tools.CHART)"
      >
        📈
      </button>

      <button
        v-if="canWriteGameState() && !isEnd && !props.is3dMode"
        :class="{ active: activeTool === Tools.SPAWN }"
        @pointerdown.stop.prevent
        @click="toggle($event, Tools.SPAWN)"
      >
        ➕
      </button>

      <button
        v-if="!props.is3dMode"
        :class="{ active: activeTool === Tools.RULER }"
        @pointerdown.stop.prevent
        @click="toggle($event, Tools.RULER)"
        :title="`${t('hotkey')}: V`"
      >
        📏
        <HotkeyTag key-label="V" />
      </button>

      <button
        v-if="canWriteGameState() && !props.is3dMode"
        :class="{ active: activeTool === Tools.PAINT }"
        @pointerdown.stop.prevent
        @click="toggle($event, Tools.PAINT)"
      >
        🖌️
      </button>

      <button
        :class="{ active: activeTool === Tools.HELP }"
        @pointerdown.stop.prevent
        @click="toggle($event, Tools.HELP)"
      >
        ❓
      </button>

      <button
        v-if="playerTeamForModal"
        :class="{ active: activeTool === Tools.BRIEFING }"
        :title="t('planningEntryModal.briefing')"
        :aria-label="t('planningEntryModal.briefing')"
        @pointerdown.stop.prevent
        @click="toggle($event, Tools.BRIEFING)"
      >
        📜
      </button>

      <button
        v-if="!props.is3dMode"
        :class="{ active: hideUnitsLayer }"
        @pointerdown.stop.prevent
        @click="toggleHideUnitsLayer"
      >
        👁️‍🗨️
      </button>
    </div>

    <DemoTool
      v-if="isAdminOrSpectatorTeam() && isEnd"
      @close="close"
    />

    <AdminTool
      v-if="isAdminOrSpectatorTeam() && activeTool === Tools.ADMIN"
      class="no-select"
      :readonly="!isAdminTeam()"
    />

    <!-- Инструменты -->


    <SpawnTool
      v-if="canWriteGameState() && activeTool === Tools.SPAWN"
      class="no-select"
    />

    <RulerTool
      v-if="activeTool === Tools.RULER"
      class="no-select"
    />

    <PaintTool
      v-if="canWriteGameState() && activeTool === Tools.PAINT"
      class="no-select"
    />

    <ChartTool
      v-if="activeTool === Tools.CHART"
      @close="close"
    />

    <SelectionPanel
      v-if="!props.is3dMode"
      :isEnd="isEnd"
      class="no-select"
    />

    <HelpPanel
      v-if="activeTool === Tools.HELP"
      @close="close"
    />

    <ClientSettingsPanel />

    <KringChat :is3d-mode="props.is3dMode" />

    <NotificationsPanel v-if="isAdminTeam() && !isEnd && !props.is3dMode" :is3d-mode="props.is3dMode" />
  </div>
</template>

<style scoped>
.krig-ui {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 10;
}

.krig-ui button:focus,
.krig-ui a:focus,
.krig-ui input:focus,
.krig-ui textarea:focus,
.krig-ui select:focus {
  outline: none;
  box-shadow: none;
}

.krig-ui *:focus-visible {
  outline: none;
  box-shadow: none;
}

/* toolbar */
.toolbar {
  position: absolute;
  top: 16px;
  left: 16px;

  display: flex;
  gap: 8px;

  pointer-events: auto;
}

.toolbar button {
  position: relative;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid #334155;
  background: #020617cc;
  color: white;
  cursor: pointer;
}

.toolbar button.active {
  background: var(--accent);
}

.top-bar {
  position: fixed;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);

  display: flex;
  flex-direction: column;   /* 🔑 ВЕРТИКАЛЬНО */
  align-items: center;
  gap: 6px;

  pointer-events: auto;
  z-index: 20;
}

</style>
