<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

const HEIGHT = 48
const WIRE_TOP = 3
const SAG = 20
const SWAG_WIDTH = 170
const BULBS_PER_SWAG = 5
const SIDE_INSET = 14
const COLORS = ['#f87171', '#fbbf24', '#4ade80', '#60a5fa', '#e879f9']

const root = ref<HTMLElement | null>(null)
const width = ref(0)
let observer: ResizeObserver | null = null

const swagCount = computed(() => Math.max(2, Math.round(width.value / SWAG_WIDTH)))
const swagWidth = computed(() => (width.value - SIDE_INSET * 2) / swagCount.value)

const wirePath = computed(() => {
  let path = `M ${SIDE_INSET} ${WIRE_TOP}`
  for (let i = 0; i < swagCount.value; i++) {
    // The curve reaches half the height of its control point.
    path += ` q ${swagWidth.value / 2} ${SAG * 2} ${swagWidth.value} 0`
  }
  return path
})

const bulbs = computed(() =>
  Array.from({ length: swagCount.value * BULBS_PER_SWAG }, (_, i) => {
    const swag = Math.floor(i / BULBS_PER_SWAG)
    const t = ((i % BULBS_PER_SWAG) + 0.5) / BULBS_PER_SWAG
    return {
      x: SIDE_INSET + (swag + t) * swagWidth.value,
      y: WIRE_TOP + 4 * SAG * t * (1 - t),
      angle: (0.5 - t) * 30,
      color: COLORS[i % COLORS.length],
      delay: `${-(i % 4) * 0.7}s`,
    }
  }),
)

onMounted(() => {
  if (!root.value) return
  observer = new ResizeObserver(([entry]) => {
    width.value = entry?.contentRect.width ?? 0
  })
  observer.observe(root.value)
})
onUnmounted(() => observer?.disconnect())
</script>

<template>
  <div ref="root" class="garland" aria-hidden="true">
    <svg v-if="width" :width="width" :height="HEIGHT">
      <defs>
        <radialGradient v-for="(color, i) in COLORS" :id="`garland-glow-${i}`" :key="color">
          <stop offset="0" :stop-color="color" stop-opacity="0.6" />
          <stop offset="1" :stop-color="color" stop-opacity="0" />
        </radialGradient>
      </defs>
      <path class="wire" :d="wirePath" />
      <g
        v-for="(bulb, i) in bulbs"
        :key="i"
        :transform="`translate(${bulb.x} ${bulb.y}) rotate(${bulb.angle})`"
      >
        <ellipse class="bulb-off" cy="8" rx="3.6" ry="5.4" :fill="bulb.color" />
        <g class="bulb-light" :style="{ animationDelay: bulb.delay }">
          <circle cy="8" r="16" :fill="`url(#garland-glow-${i % COLORS.length})`" />
          <ellipse cy="8" rx="3.6" ry="5.4" :fill="bulb.color" />
          <ellipse cx="-1" cy="7" rx="1" ry="2" fill="#fff" fill-opacity="0.75" />
        </g>
        <rect class="socket" x="-2.2" y="-1" width="4.4" height="4.6" rx="1" />
      </g>
    </svg>
  </div>
</template>

<style scoped>
.garland {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  pointer-events: none;
}

.garland svg {
  display: block;
  overflow: visible;
}

.wire {
  fill: none;
  stroke: #2f6b4a;
  stroke-width: 2;
}

.socket {
  fill: #2f6b4a;
}

.bulb-off {
  opacity: 0.35;
}

.bulb-light {
  animation: garland-twinkle 2.8s ease-in-out infinite;
}

@keyframes garland-twinkle {
  0%,
  45%,
  100% {
    opacity: 1;
  }
  70% {
    opacity: 0.12;
  }
}

@media (prefers-reduced-motion: reduce) {
  .bulb-light {
    animation: none;
  }
}
</style>
