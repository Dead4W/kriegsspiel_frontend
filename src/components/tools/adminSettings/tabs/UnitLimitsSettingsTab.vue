<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UnitLimitsEditor from '@/components/UnitLimitsEditor.vue'
import { RoomGameStage } from '@/enums/roomStage'
import { getSpawnUnitTypes } from '@/engine/resourcePack/units'
import { createUnitLimitsDraft, toUnitLimitOptions, type LimitTeam } from '@/game/unitLimits'

/**
 * How much of each kind of unit a side may raise during planning.
 *
 * This is the force allocation for the scenario, and it is the only thing
 * standing between a player and an army of whatever the pack's best unit
 * happens to be. Read by the board before a unit is placed, by the server
 * before it is stored, and by an automated player when it works out what to
 * field — so leaving a type blank is not a shrug, it grants an unlimited
 * number of them.
 */
const props = withDefaults(defineProps<{
  readonly?: boolean
}>(), {
  readonly: false,
})

const emit = defineEmits<{
  (e: 'capture-mode-change', hidden: boolean): void
}>()

const { t } = useI18n()

const isSaved = ref(false)
let savedStateTimeout: ReturnType<typeof setTimeout> | undefined

/** The server only takes a new allowance while the sides are still setting up. */
const isPlanning = window.ROOM_WORLD.stage === RoomGameStage.PLANNING
const isLocked = computed(() => props.readonly || !isPlanning)

const unitTypes = computed(() => getSpawnUnitTypes().map((type) => ({
  type: String(type),
  label: t(`unit.${type}`),
})))

function readDraft() {
  return createUnitLimitsDraft({
    ...window.ROOM_SETTINGS,
    teamUnitLimits: window.ROOM_SETTINGS?.teamUnitLimits ?? window.ROOM_PARAMS?.teamUnitLimits,
  })
}

const draft = ref(readDraft())

function save() {
  if (isLocked.value) return
  const options = toUnitLimitOptions(draft.value, unitTypes.value.map(({ type }) => type))

  window.ROOM_WORLD.events.emit('api', {
    type: 'room_options_update',
    data: options,
  })
  Object.assign(window.ROOM_SETTINGS, options)
  if (window.ROOM_PARAMS) window.ROOM_PARAMS.teamUnitLimits = options.teamUnitLimits
  draft.value = readDraft()

  isSaved.value = true
  if (savedStateTimeout) clearTimeout(savedStateTimeout)
  savedStateTimeout = setTimeout(() => {
    isSaved.value = false
  }, 2000)
}

function usedBy(team: LimitTeam, type: string): number {
  return window.ROOM_WORLD.units.list()
    .filter((unit) => unit.team === team && unit.type === type && !unit.hypothetical)
    .length
}

onBeforeUnmount(() => {
  if (savedStateTimeout) clearTimeout(savedStateTimeout)
  emit('capture-mode-change', false)
})
</script>

<template>
  <section class="unit-limits-tab">
    <div class="settings-group">
      <h3>{{ t('unitLimits.title') }}</h3>
      <p v-if="!isPlanning" class="hint">{{ t('unitLimits.planning_only') }}</p>

      <UnitLimitsEditor
        v-model="draft"
        :unit-types="unitTypes"
        :readonly="isLocked"
        :used-by="usedBy"
      />

      <button
        v-if="!isLocked"
        type="button"
        class="save-button"
        :class="{ saved: isSaved }"
        @click="save"
      >
        {{ isSaved ? t('unitLimits.saved') : t('unitLimits.save') }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.unit-limits-tab {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.settings-group {
  border: 1px solid #334155;
  border-radius: 10px;
  padding: 12px;
  background: rgba(15, 23, 42, 0.35);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.settings-group h3 {
  margin: 0;
  font-size: 13px;
  color: #93c5fd;
}

.hint {
  margin: 0;
  color: #94a3b8;
  font-size: 12px;
}

.save-button {
  align-self: flex-start;
  border: 1px solid #2563eb;
  background: #1d4ed8;
  color: white;
  border-radius: 8px;
  padding: 7px 12px;
  cursor: pointer;
}

.save-button:hover {
  background: #1e40af;
}

.save-button.saved,
.save-button.saved:hover {
  border-color: #16a34a;
  background: #15803d;
}
</style>
