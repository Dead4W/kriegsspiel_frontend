<script setup lang="ts">
import { computed, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Team } from '@/enums/teamKeys'
import {
  isGeneralType,
  seedShopDraft,
  UNIT_LIMIT_MODES,
  type LimitTeam,
  type UnitLimitsDraft,
} from '@/game/unitLimits'

/**
 * The force allowance form, shared by room creation and the umpire's settings.
 * It edits the draft in place; the parent decides when to send it.
 */
const draft = defineModel<UnitLimitsDraft>({ required: true })

const props = withDefaults(defineProps<{
  unitTypes: Array<{ type: string; label: string }>
  readonly?: boolean
  /** How many of a type a side already has placed; omitted before the room exists. */
  usedBy?: (team: LimitTeam, type: string) => number
}>(), {
  readonly: false,
  usedBy: undefined,
})

const { t } = useI18n()
const modeId = useId()

const teams = computed(() => [
  { key: Team.RED as LimitTeam, label: t('team.red') },
  { key: Team.BLUE as LimitTeam, label: t('team.blue') },
])
const isShop = computed(() => draft.value.mode === 'shop')

function isOverspent(team: LimitTeam, type: string): boolean {
  const limit = draft.value.limits[team][type]
  if (!props.usedBy || limit === '' || limit === undefined) return false
  return props.usedBy(team, type) > limit
}

/** Spent at the prices being edited, so a price change shows its effect at once. */
function spentBy(team: LimitTeam): number {
  return props.unitTypes.reduce((total, { type }) => {
    if (isGeneralType(type)) return total
    return total + (Number(draft.value.costs[type]) || 0) * (props.usedBy?.(team, type) ?? 0)
  }, 0)
}

function clearLimits() {
  draft.value.limits = { [Team.RED]: {}, [Team.BLUE]: {} }
  seedIfShop()
}

/** Gives both sides the same allowance, which is how most scenarios start. */
function mirrorFrom(from: LimitTeam) {
  const other = from === Team.RED ? Team.BLUE : Team.RED
  draft.value.limits[other] = { ...draft.value.limits[from] }
  draft.value.points[other] = draft.value.points[from]
}

function seedIfShop() {
  if (isShop.value) seedShopDraft(draft.value, props.unitTypes.map(({ type }) => type))
}

watch([draft, isShop, () => props.unitTypes], seedIfShop, { immediate: true })
</script>

<template>
  <div class="unit-limits-editor">
    <div class="mode-row">
      <label :for="modeId">{{ t('unitLimits.mode_label') }}</label>
      <select :id="modeId" v-model="draft.mode" :disabled="readonly">
        <option v-for="mode in UNIT_LIMIT_MODES" :key="mode" :value="mode">
          {{ t(`unitLimits.mode.${mode}`) }}
        </option>
      </select>
    </div>
    <p class="hint">{{ t(`unitLimits.hint.${draft.mode}`) }}</p>

    <table class="limits-table">
      <thead>
        <tr>
          <th>{{ t('unitLimits.type_column') }}</th>
          <th v-if="isShop">{{ t('unitLimits.cost_column') }}</th>
          <th v-for="team in teams" :key="team.key">
            {{ isShop ? t('unitLimits.cap_column', { team: team.label }) : team.label }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="isShop" class="points-row">
          <td colspan="2">{{ t('unitLimits.points') }}</td>
          <td v-for="team in teams" :key="team.key">
            <div class="limit-cell">
              <input
                v-model.number="draft.points[team.key]"
                type="number"
                min="0"
                step="1"
                :disabled="readonly"
                :aria-label="`${t('unitLimits.points')}: ${team.label}`"
                :class="{ overspent: spentBy(team.key) > (Number(draft.points[team.key]) || 0) }"
              />
              <span v-if="usedBy" class="used">{{ spentBy(team.key) }}</span>
            </div>
          </td>
        </tr>
        <tr v-for="unit in unitTypes" :key="unit.type">
          <td>{{ unit.label }}</td>
          <td v-if="isShop">
            <span v-if="isGeneralType(unit.type)" class="used">—</span>
            <input
              v-else
              v-model.number="draft.costs[unit.type]"
              type="number"
              min="0"
              step="1"
              placeholder="0"
              :disabled="readonly"
              :aria-label="`${t('unitLimits.cost_column')}: ${unit.label}`"
            />
          </td>
          <td v-for="team in teams" :key="team.key">
            <div class="limit-cell">
              <input
                v-model.number="draft.limits[team.key][unit.type]"
                type="number"
                min="0"
                step="1"
                :disabled="readonly"
                :class="{ overspent: isOverspent(team.key, unit.type) }"
                :aria-label="`${unit.label}: ${team.label}`"
                :placeholder="isShop && isGeneralType(unit.type) ? '1' : t('unitLimits.unlimited')"
              />
              <span v-if="usedBy" class="used">{{ usedBy(team.key, unit.type) }}</span>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <div v-if="!readonly" class="actions">
      <button type="button" class="secondary-btn" @click="mirrorFrom(Team.RED)">
        {{ t('unitLimits.mirror_red') }}
      </button>
      <button type="button" class="secondary-btn" @click="mirrorFrom(Team.BLUE)">
        {{ t('unitLimits.mirror_blue') }}
      </button>
      <button type="button" class="secondary-btn" @click="clearLimits">
        {{ t('unitLimits.clear') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.unit-limits-editor {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mode-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.mode-row label {
  margin: 0;
  font-size: 12px;
  color: #cbd5e1;
}

.mode-row select,
.limits-table input {
  box-sizing: border-box;
  border: 1px solid #334155;
  border-radius: 8px;
  padding: 6px 8px;
  color: #f8fafc;
  background: rgba(2, 6, 23, 0.78);
  font-family: inherit;
}

.limits-table input {
  width: 100%;
  min-width: 56px;
  max-width: 90px;
}

.mode-row select:focus,
.limits-table input:focus {
  outline: none;
  border-color: #3b82f6;
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.2);
}

.limits-table input.overspent {
  border-color: #dc2626;
}

.hint {
  margin: 0;
  color: #94a3b8;
  font-size: 12px;
}

.limits-table {
  width: 100%;
  border-collapse: collapse;
}

.limits-table th,
.limits-table td {
  padding: 5px 8px;
  text-align: left;
  font-size: 12px;
  color: #e2e8f0;
  border-bottom: 1px solid rgba(51, 65, 85, 0.6);
}

.limits-table th {
  font-weight: 600;
  color: #cbd5e1;
}

.points-row td {
  font-weight: 600;
  background: rgba(30, 58, 95, 0.35);
}

.limit-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.used {
  color: #94a3b8;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.secondary-btn {
  border: 1px solid #475569;
  background: #0f172a;
  color: #cbd5e1;
  border-radius: 8px;
  padding: 6px 10px;
  font-size: 12px;
  cursor: pointer;
}

.secondary-btn:hover {
  border-color: #64748b;
  background: #1e293b;
}
</style>
