<script setup lang="ts">
import { computed } from 'vue'
import { getIconUrl } from '@/engine/assets/icons'
import { toProxyAssetUrl } from '@/engine/assets/proxy'

/** Icon from the engine or a resource pack: an image URL, or text such as an emoji. */
const props = defineProps<{
  icon: string
}>()

const url = computed(() => getIconUrl(props.icon))

function onError(event: Event) {
  const img = event.target as HTMLImageElement
  const proxyUrl = toProxyAssetUrl(url.value ?? '')
  if (proxyUrl && img.src !== proxyUrl) img.src = proxyUrl
}
</script>

<template>
  <img v-if="url" :key="url" class="game-icon" :src="url" alt="" draggable="false" @error="onError" />
  <template v-else>{{ icon }}</template>
</template>

<style scoped>
.game-icon {
  display: inline-block;
  width: 1.4em;
  height: 1.4em;
  vertical-align: middle;
  object-fit: contain;
}
</style>
