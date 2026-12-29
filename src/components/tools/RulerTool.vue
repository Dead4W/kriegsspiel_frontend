<script setup lang="ts">
import {onBeforeUnmount, onMounted, ref, watch} from 'vue'
import type {vec2} from '@/engine/types.ts'
import {isAdminTeam} from '@/game/roomGuards.ts'

const shareForPlayers = ref(false)

let points: vec2[] = []
let preview: vec2 | null = null

function publish() {
  window.ROOM_WORLD.rulers.setLocal(points, preview, isAdminTeam() && shareForPlayers.value)
}

function reset() {
  points = []
  preview = null
  publish()
}

function isUiEventTarget(target: EventTarget | null) {
  return !!(target as HTMLElement | null)?.closest?.('.krig-ui')
}

function worldPosFromEvent(e: PointerEvent) {
  return window.ROOM_WORLD.camera.screenToWorld({ x: e.clientX, y: e.clientY })
}

function onPointerDown(e: PointerEvent) {
  if (isUiEventTarget(e.target)) return

  // ПКМ → сброс
  if (e.button === 2) {
    reset()
    return
  }

  points.push(worldPosFromEvent(e))
  preview = null
  publish()
}

function onPointerMove(e: PointerEvent) {
  // Над интерфейсом курсор для других игроков стоит на месте — линейка тоже.
  if (!points.length || isUiEventTarget(e.target)) return
  preview = worldPosFromEvent(e)
  publish()
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') reset()
}

watch(shareForPlayers, publish)

onMounted(() => {
  window.INPUT.IGNORE_UNIT_INTERACTION = true
  window.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('keydown', onKeyDown)
})

onBeforeUnmount(() => {
  window.INPUT.IGNORE_UNIT_INTERACTION = false
  window.removeEventListener('pointerdown', onPointerDown)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('keydown', onKeyDown)
  reset()
})
</script>

<template>
  <div v-if="isAdminTeam()" class="ruler-panel">
    <h3>{{ $t('tools.ruler') }}</h3>
    <button
      class="share-btn"
      :class="{ active: shareForPlayers }"
      @click="shareForPlayers = !shareForPlayers"
    >
      {{ $t('tools.paint.share_for_players') }}
    </button>
  </div>
</template>

<style scoped>
.ruler-panel {
  position: absolute;
  top: 64px;
  left: 16px;

  padding: 12px;

  background: #020617ee;
  border: 1px solid #334155;
  border-radius: 10px;

  color: white;
  pointer-events: auto;
}

h3 {
  margin: 0 0 10px;
  font-size: 14px;
}

.share-btn {
  padding: 5px 8px;
  border-radius: 8px;
  border: 1px solid #334155;
  background: #020617;
  color: white;
  font-size: 12px;
  cursor: pointer;
}

.share-btn:hover {
  background: rgba(21, 32, 83, 0.8);
}

.share-btn.active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 25%, transparent);
  color: var(--accent);
}
</style>
