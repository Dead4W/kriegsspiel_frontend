<script setup lang="ts">
import {useI18n} from 'vue-i18n'
import type {BaseUnit, StatKey} from '@/engine/units/baseUnit'
import {computed, onMounted, onUnmounted, ref, watch, type UnwrapRef} from "vue";
import {ROOM_SETTING_KEYS} from "@/enums/roomSettingsKeys.ts";
import {unitType} from "@/engine";
import {clamp} from "@/engine/math.ts";
import {CLIENT_SETTING_KEYS} from "@/enums/clientSettingsKeys.ts";
import { canWriteGameState, isAdminOrSpectatorTeam, isAdminTeam, isUnitFatigueShown } from "@/game/roomGuards.ts";
import { getFatigueConfig } from '@/engine/resourcePack/fatigue'
import { getFatigueRatesPerMinute } from '@/engine/units/fatigue'
import { canPlayerUseDirectViewOrder } from '@/engine/units/directViewOrderRules'
import { isSuppressionShown } from '@/engine/units/suppression'
import { SUPPRESSION_ICON } from '@/engine/assets/icons'
import { getEnvironmentIcon } from '@/engine/resourcePack/environment'
import { getFormationPanelIcon } from '@/engine/resourcePack/formations'
import GameIcon from '@/components/ui/GameIcon.vue'

const props = defineProps<{ unit: UnwrapRef<BaseUnit> }>()
const unit = computed(() => props.unit)

const emit = defineEmits<{
  (e: 'edit'): void
}>()

const { t } = useI18n()

const typeLabel = computed(() => t(`unit.${unit.value.type}`))

/* Refs */

const isMessenger = ref(false);
const isStatsOpen = ref(false)
const isSuppressed = ref(false)

/* Logic */

const onEdit = (emitChanged = true) => {
  if (!canWriteGameState()) return
  window.ROOM_WORLD.units.addUnitDirty(unit.value.id)
  if (emitChanged) {
    emit('edit')
  }
}

function onEditChange() {
  onEdit(true)
}

function barStyle(value: number, min: number, max: number) {
  const ratio = Math.max(0, Math.min(1, (value - min) / (max - min)))
  const percent = Math.round(ratio * 100)

  if (percent <= 5) {
    return { width: `${percent}%`, backgroundColor: '#ef4444' }
  }

  const r = Math.round(239 + (34 - 239) * ratio)
  const g = Math.round(68 + (197 - 68) * ratio)
  const b = Math.round(68 + (94 - 68) * ratio)

  return {
    width: `${percent}%`,
    backgroundColor: `rgb(${r}, ${g}, ${b})`,
  }
}

function fatigueBarStyle(value: number) {
  const max = getFatigueConfig().max
  const ratio = Math.max(0, Math.min(1, value / max))
  const r = Math.round(34 + (239 - 34) * ratio)
  const g = Math.round(197 + (68 - 197) * ratio)
  const b = Math.round(94 + (68 - 94) * ratio)
  return {
    width: `${Math.round(ratio * 100)}%`,
    backgroundColor: `rgb(${r}, ${g}, ${b})`,
  }
}

function percentClass(key: StatKey, p: number): string {
  if (key === 'takeDamageMod') {
    if (p < 100) return 'pos'
    if (p > 100) return 'neg'
  } else {
    if (p > 100) return 'pos'
    if (p < 100) return 'neg'
  }
  return 'aaa'
}

// PROXIES
function formatStatInput(value: number | undefined) {
  const safeValue = value ?? 0
  return safeValue % 1 === 0 ? String(safeValue) : safeValue.toFixed(2)
}

function syncInputValues() {
  hpProxy.value = formatStatInput(unit.value.hp)
  ammoProxy.value = formatStatInput(unit.value.ammo)
  fatigueProxy.value = formatStatInput(unit.value.fatigue)
}

function commitInput(normalizeInput = true) {
  if (!canWriteGameState()) {
    syncInputValues()
    return
  }
  let changed = false

  const hp = Number(hpProxy.value.replace(',', '.'))
  if (!Number.isNaN(hp)) {
    const nextHp = clamp(hp, 0, unit.value.stats.maxHp!)
    if (unit.value.hp !== nextHp) {
      unit.value.hp = nextHp
      changed = true
    }
  }

  const ammo = Number(ammoProxy.value.replace(',', '.'))
  if (!Number.isNaN(ammo) && unit.value.stats.ammoMax != null) {
    const nextAmmo = clamp(ammo, 0, unit.value.stats.ammoMax)
    if (unit.value.ammo !== nextAmmo) {
      unit.value.ammo = nextAmmo
      changed = true
    }
  }

  const fatigue = Number(fatigueProxy.value.replace(',', '.'))
  if (!Number.isNaN(fatigue)) {
    const nextFatigue = clamp(fatigue, 0, getFatigueConfig().max)
    if (unit.value.fatigue !== nextFatigue) {
      unit.value.fatigue = nextFatigue
      changed = true
    }
  }

  if (normalizeInput) {
    syncInputValues()
  }

  if (changed) {
    onEdit(normalizeInput)
  }
}

function commitInputOnInput() {
  commitInput(false)
}

function commitInputOnChange() {
  commitInput(true)
}

const ammoProxy = ref('0')
const hpProxy = ref('0')
const fatigueProxy = ref('0')

function isEnabledAmmo() {
  return !!window.ROOM_SETTINGS[ROOM_SETTING_KEYS.LIMITED_AMMO]
}

function isEnabledFatigue() {
  return !!unit.value && isUnitFatigueShown(unit.value)
}

/** Read off the unit's orders, so shown only to those who have them. */
const fatigueRates = computed(() => {
  refreshKey.value
  if (!isEnabledFatigue()) return null
  const target = unit.value as BaseUnit
  if (!isAdminOrSpectatorTeam() && !canPlayerUseDirectViewOrder([target])) return null
  return getFatigueRatesPerMinute(target)
})

function formatFatigueRate(value: number, sign: string) {
  return value > 0 ? `${sign}${value.toFixed(3)}` : '0'
}

function formatHpLost(value: number) {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0
  const rounded = safe >= 10 || safe === 0 ? Math.round(safe) : Math.round(safe * 10) / 10
  return rounded === 0 ? '0' : `−${rounded}`
}

function hpLost5min() {
  return unit.value.getDisplayedHpLost5min()
}

function modifierIcon(type: string, state: string): string {
  if (type === 'env') return getEnvironmentIcon(state)
  if (type === 'formation') return getFormationPanelIcon(state)
  return ''
}

type StatModifierView = { key: string; icon?: string; label: string; percent: number }

/**
 * Stat as the card shows it. Suppression is added here and not to `unit.damage`:
 * the engine blocks the shot itself and still needs the damage to work out how
 * the unit suppresses others.
 */
function statView(statKey: StatKey) {
  const info = unit.value.getStatModifierInfo(statKey)
  const modifiers: StatModifierView[] = info.sources.map((source) => ({
    key: `${source.type}.${source.state}`,
    icon: modifierIcon(source.type, source.state),
    label: t(`${source.type}.${source.state}`),
    percent: Math.round(source.multiplier * 100),
  }))
  if (statKey !== 'damage' || !isSuppressed.value) {
    return { value: unit.value[statKey], percent: info.percent, modifiers }
  }
  modifiers.push({
    key: 'suppression',
    icon: SUPPRESSION_ICON,
    label: t('stat.suppressed'),
    percent: 0,
  })
  return { value: 0, percent: 0, modifiers }
}

function isDebug() {
  return window.CLIENT_SETTINGS[CLIENT_SETTING_KEYS.DEBUG_MODE]
}

function copyUnitState() {
  const json = JSON.stringify(unit.value.toState(), null, 2)
  void navigator.clipboard?.writeText(json)
}

// force refresh on changed
const refreshKey = ref(0)
function syncSelection(data: {reason: string}) {
  // Updated on socket messages too: it does not remount the inputs being edited.
  isSuppressed.value = isSuppressionShown(unit.value as BaseUnit)
  if (data.reason === 'ws') {
    return;
  }
  isMessenger.value = unit.value.type === unitType.MESSENGER;
  syncInputValues()
  refreshKey.value++
}
watch(() => props.unit.id, () => syncSelection({reason: 'unit-prop'}), {immediate: true})
onMounted(() => {
  window.ROOM_WORLD.events.on('changed', syncSelection)
})
onUnmounted(() => {
  window.ROOM_WORLD.events.off('changed', syncSelection)
})

</script>

<template>
  <div class="detail-panel" :key="refreshKey">
    <div class="header">
      <div class="type-row">
        <span class="team-dot" :class="unit.team" />
        <span class="type-text">{{ typeLabel }}</span>
        <span class="type-text" v-if="isDebug()">#{{ unit.id }}</span>
      </div>

      <input
        class="name"
        v-model="unit.label"
        :disabled="!canWriteGameState()"
        :placeholder="t('stat.name')"
        @keydown.stop
        @change="onEditChange"
      />

      <div v-if="isDebug()" class="debug-actions">
        <button type="button" class="debug-copy-btn" @click="copyUnitState">
          {{ t('stat.debug_copy_unit_state') }}
        </button>
      </div>
    </div>

    <div class="detail-body">
      <div class="detail-main">

        <!-- HP -->
        <div class="stat">
          <label>{{ t('stat.hp') }}</label>
          <input
            type="text"
            inputmode="decimal"
            v-model="hpProxy"
            :disabled="!canWriteGameState()"
            min="0"
            :max="unit.stats.maxHp"
            @keydown.stop
            @input="commitInputOnInput"
            @change="commitInputOnChange"
          />
          <span>/ {{ unit.stats.maxHp }}</span>

          <div class="bar">
            <div
              class="fill"
              :style="barStyle(unit.hp, 0, unit.stats.maxHp)"
            />
          </div>
        </div>

        <div v-if="isAdminOrSpectatorTeam() || hpLost5min() > 0" class="stat">
          <label>{{ t('stat.hp_lost_5min') }}</label>
          <span :class="{ 'hp-lost': hpLost5min() > 0 }">{{ formatHpLost(hpLost5min()) }}</span>
        </div>

        <!-- Ammo -->
        <div v-if="isEnabledAmmo() && unit.stats.ammoMax != null" class="stat">
          <label>{{ t('stat.ammo') }} ({{ t('time.hours') }})</label>
          <input
            type="text"
            inputmode="decimal"
            v-model="ammoProxy"
            :disabled="!canWriteGameState()"
            min="0"
            :max="unit.stats.ammoMax"
            @keydown.stop
            @input="commitInputOnInput"
            @change="commitInputOnChange"
          />
          <span>/ {{ unit.stats.ammoMax }}</span>

          <div class="bar ammo">
            <div
              class="fill"
              :style="barStyle(unit.ammo ?? 0, 0, unit.stats.ammoMax)"
            />
          </div>
        </div>

        <!-- FATIGUE -->
        <div v-if="isEnabledFatigue()" class="stat">
          <label>{{ t('stat.fatigue') }}</label>
          <input
            type="text"
            inputmode="decimal"
            v-model="fatigueProxy"
            :disabled="!canWriteGameState()"
            min="0"
            :max="getFatigueConfig().max"
            @keydown.stop
            @input="commitInputOnInput"
            @change="commitInputOnChange"
          />
          <span>/ {{ getFatigueConfig().max }}</span>

          <div class="bar">
            <div class="fill" :style="fatigueBarStyle(unit.fatigue)" />
          </div>
        </div>

        <template v-if="fatigueRates">
          <div class="stat">
            <label>{{ t('stat.fatigue_gain_per_min') }}</label>
            <span :class="{ 'fatigue-gain': fatigueRates.gain > 0 }">
              {{ formatFatigueRate(fatigueRates.gain, '+') }}
            </span>
          </div>
          <div class="stat">
            <label>{{ t('stat.fatigue_recovery_per_min') }}</label>
            <span :class="{ 'fatigue-recovery': fatigueRates.recovery > 0 }">
              {{ formatFatigueRate(fatigueRates.recovery, '−') }}
            </span>
          </div>
        </template>

        <!-- MORALE -->
        <div class="stat" v-if="isAdminTeam()">
          <label>{{ t('stat.morale') }}</label>
          <input
            type="number"
            v-model="unit.morale"
            @keydown.stop
            @change="onEditChange"
          />
        </div>

        <!-- TOGGLE STATS -->
        <button
          type="button"
          class="stats-toggle"
          :aria-expanded="isStatsOpen"
          @click="isStatsOpen = !isStatsOpen"
        >
          <span>{{ t('stat.details') }}</span>
          <span class="arrow" :class="{ open: isStatsOpen }">▾</span>
        </button>

        <template v-if="isStatsOpen">
          <!-- Messages -->
          <template v-if="isMessenger">
            <hr>
            <div v-for="m of unit.messages" class="stat-mod">
              <div class="stat-value">
                <span class="final">
                  {{ m.author }}
                </span>
                <span class="origin">
                  {{ m.time }}
                </span>
              </div>
              <div class="stat-value">
                <span class="origin">
                  {{ m.text }}
                </span>
              </div>
            </div>
          </template>

          <template v-if="unit.type !== unitType.MESSENGER">
            <!-- Readonly stats -->
            <div
              v-for="statKey in ['damage','speed','takeDamageMod','attackRange','visionRange']"
              :key="statKey"
              class="stat-mod"
            >
              <label>{{ statKey === 'speed' ? t('stat.speed_m_per_min') : t(`stat.${statKey}`) }}</label>

              <!-- main stat text -->
              <div class="stat-value">
            <span class="final" v-if="statKey === 'takeDamageMod' || statKey === 'damage'">
              {{ statView(statKey).value.toFixed(2) }}
            </span>
                <span class="final" v-else>
              {{ Math.round(statView(statKey as StatKey).value) }}
            </span>

                <span
                  v-if="statView(statKey as StatKey).percent !== 100"
                  class="origin"
                  :class="percentClass(statKey as StatKey, statView(statKey as StatKey).percent)"
                >
              (
              {{ Math.round(unit.stats[statKey as StatKey]) }}
              *
              {{ statView(statKey as StatKey).percent }}%
              )
            </span>
              </div>

              <!-- modifier cards -->
              <div
                v-if="statView(statKey as StatKey).modifiers.length"
                class="modifier-cards"
              >
                <div
                  v-for="m in statView(statKey as StatKey).modifiers"
                  :key="m.key"
                  class="modifier-card"
                  :class="percentClass(statKey as StatKey, m.percent)"
                >
                  <span class="env">
                    <GameIcon v-if="m.icon" :icon="m.icon" /> {{ m.label }}
                  </span>
                  <span class="percent">
                    {{ m.percent }}%
                  </span>
                </div>
              </div>
            </div>

            <template v-if="isAdminOrSpectatorTeam()">
              <div
                class="stat-mod"
              >
                <label>{{ t(`stat.height`) }}</label>

                <!-- main stat text -->
                <div class="stat-value">
            <span class="final">
              {{ Math.round(unit.height) }}m
            </span>
                </div>
              </div>
            </template>
          </template>
        </template>

      </div>
    </div>
  </div>
</template>

<style scoped>
.detail-panel {
  overflow-y: auto;
  margin: 0 auto;
  width: 400px;
  padding: 12px;
  background: #020617ee;
  border: 1px solid #334155;
  border-radius: 0 12px 12px 0;
  color: white;
  pointer-events: auto;
}

.header {
  margin-bottom: 8px;
}

.type-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.type-text {
  font-size: 11px;
  color: #94a3b8;
}

.name {
  width: 100%;
  padding: 6px;
  border-radius: 6px;
  border: 1px solid #334155;
  background: #020617;
  color: white;
}

.debug-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}

.debug-copy-btn {
  border: 1px solid #334155;
  border-radius: 6px;
  background: #020617;
  color: #cbd5f5;
  font-size: 11px;
  padding: 4px 8px;
  cursor: pointer;
}

.debug-copy-btn:hover {
  color: white;
  border-color: var(--accent);
}

.detail-body {
  display: flex;
  gap: 12px;
}

.detail-main {
  flex: 1;
  min-width: 0;
}

.stat {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
  font-size: 12px;
  min-height: 20px;
}

.stat-mod {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-bottom: 6px;
  font-size: 12px;
  min-height: 20px;
}

.stat-mod label {
  width: 128px;
  flex-shrink: 0;
}

.stat-mod .final {
  width: 50px;
}

.stat label {
  width: 90px;
  color: #94a3b8;
}

.hp-lost {
  color: #fca5a5;
}

.stat input {
  width: 60px;
  background: #020617;
  border: 1px solid #334155;
  border-radius: 4px;
  color: white;
  padding: 2px 4px;
}

/* ===== stat value ===== */

.stat-value {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 110px;
}

.stat-value .final {
  font-weight: 600;
}

.stat-value .origin {
  font-size: 11px;
  opacity: 0.9;
}

.stat-value .origin.pos {
  color: #86efac;
}

.stat-value .origin.neg {
  color: #fca5a5;
}

/* ===== modifier cards ===== */

.modifier-cards {
  margin-left: auto;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.modifier-card {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 6px;
  border-radius: 6px;
  font-size: 10px;
  background: #020617;
  border: 1px solid #334155;
  min-width: 92px;
}

.modifier-card.pos {
  border-color: #14532d;
  color: #86efac;
}

.modifier-card.neg {
  border-color: #7f1d1d;
  color: #fca5a5;
}

.modifier-card .env {
  opacity: 0.85;
}

.modifier-card .percent {
  font-weight: 600;
}

/* ===== bars ===== */

.bar {
  flex: 1;
  height: 6px;
  background: #1e293b;
  border-radius: 4px;
  overflow: hidden;
}

.bar.ammo .fill {
  background: #3b82f6;
}

.fill {
  height: 100%;
  background: #22c55e;
}

/* ===== team dot ===== */

.team-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.team-dot.red { background: #ef4444 }
.team-dot.blue { background: #3b82f6 }
.team-dot.neutral { background: #94a3b8 }

.stats-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid #334155;
  border-radius: 6px;
  background: #0f172a;
  cursor: pointer;
  font-size: 11px;
  color: #cbd5e1;
  margin: 6px 0 8px;
  user-select: none;
}

.stats-toggle:hover,
.stats-toggle:focus-visible {
  border-color: var(--accent);
  color: white;
  background: #111c30;
}

.stats-toggle:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.stats-toggle .arrow {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 999px;
  background: #1e293b;
  color: white;
  transition: transform 0.2s ease;
}

.stats-toggle .arrow.open {
  transform: rotate(180deg);
}

.stat .fatigue-gain {
  color: #ef4444;
}

.stat .fatigue-recovery {
  color: #22c55e;
}
</style>
