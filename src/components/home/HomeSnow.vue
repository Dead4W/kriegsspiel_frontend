<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { COLUMN_WIDTH, SnowPile } from './snowPile'
import { boxDrops, textShape, type TextShape } from './snowShapes'

/**
 * Falling snow that piles up on elements marked with `data-snow`:
 * "card" catches the snow of the whole screen, "button" and "text" get flakes of
 * their own, and on "text" the snow lies on the letters.
 */
const props = defineProps<{ root: HTMLElement | null }>()

type SurfaceKind = 'card' | 'button' | 'text'

interface Surface {
  el: HTMLElement
  kind: SurfaceKind
  maxHeight: number
  pile: SnowPile
  /** Bounds of the snowy edge: the element, or the letters for a text. */
  rect: DOMRect
  text?: TextShape | null
  /** Changes when the edge has to be measured again. */
  shapeKey: string
}

interface Flake {
  x: number
  y: number
  size: number
  speed: number
  sway: number
  phase: number
  /** Sideways push from the cursor, fades out. */
  push: number
  alpha: number
  /** The button or text this flake falls on; null for the snow in the background. */
  target: Surface | null
}

interface Puff {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  life: number
}

const AREA_PER_FLAKE = 7500
const MAX_FLAKES = 280
const TARGET_FLAKE_SHARE = 0.32
const FLAKE_VOLUME = 30
const SNOW_HEIGHT: Record<SurfaceKind, number> = { card: 18, button: 8, text: 7 }
const MAX_TEXT_SLOPE = 0.8
const MAX_JOINED_DROP = 10
const BRUSH_RADIUS = 20
const PUSH_RADIUS = 70
const MAX_PUFFS = 200
const SURFACE_SCAN_MS = 500

const canvas = ref<HTMLCanvasElement | null>(null)

let ctx: CanvasRenderingContext2D | null = null
let width = 0
let height = 0
let frame = 0
let observer: ResizeObserver | null = null
let lastTime = 0
let lastScan = -Infinity
let surfaces: Surface[] = []
let flakes: Flake[] = []
let puffs: Puff[] = []
let pointer: { x: number; y: number } | null = null

function scanSurfaces() {
  const elements = [...(props.root?.querySelectorAll<HTMLElement>('[data-snow]') ?? [])]
  surfaces = elements.map((el) => {
    const known = surfaces.find((s) => s.el === el)
    if (known) return known
    const kind = el.dataset.snow as SurfaceKind
    const maxHeight = SNOW_HEIGHT[kind]
    return { el, kind, maxHeight, pile: new SnowPile(maxHeight), rect: new DOMRect(), shapeKey: '' }
  })
}

function measureSurfaces() {
  for (const s of surfaces) {
    const box = s.el.getBoundingClientRect()
    const shapeKey = `${box.width}x${box.height} ${s.kind === 'text' ? s.el.textContent : ''}`
    if (shapeKey !== s.shapeKey) {
      s.shapeKey = shapeKey
      if (s.kind === 'text') {
        s.text = textShape(s.el)
        s.pile.reshape(s.text?.drops ?? new Float32Array(0), MAX_TEXT_SLOPE)
      } else {
        const radius = parseFloat(getComputedStyle(s.el).borderTopLeftRadius) || 0
        s.pile.reshape(boxDrops(box.width, radius))
      }
    }
    s.rect = s.text
      ? new DOMRect(box.left + s.text.left, box.top + s.text.top, s.text.width, s.text.height)
      : box
  }
}

/** Wider elements get more flakes, so the snow grows evenly. */
function pickTarget(): Surface | null {
  const targets = surfaces.filter((s) => s.kind !== 'card')
  let left = Math.random() * targets.reduce((sum, s) => sum + s.rect.width, 0)
  return targets.find((s) => (left -= s.rect.width) < 0) ?? null
}

function spawnFlake(anywhere = false): Flake {
  const target = Math.random() < TARGET_FLAKE_SHARE ? pickTarget() : null
  const size = 1 + Math.random() * 1.8
  return {
    x: target ? target.rect.left + Math.random() * target.rect.width : Math.random() * width,
    y: anywhere ? Math.random() * height : -10 - Math.random() * 40,
    size,
    speed: 22 + size * 14 + Math.random() * 10,
    sway: target ? 5 : 8 + Math.random() * 12,
    phase: Math.random() * Math.PI * 2,
    push: 0,
    alpha: 0.35 + Math.random() * 0.45,
    target,
  }
}

function fillFlakes() {
  const count = Math.min(MAX_FLAKES, Math.round((width * height) / AREA_PER_FLAKE))
  flakes.length = Math.min(flakes.length, count)
  while (flakes.length < count) flakes.push(spawnFlake(true))
}

function resize() {
  if (!canvas.value || !ctx) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  width = canvas.value.clientWidth
  height = canvas.value.clientHeight
  canvas.value.width = Math.round(width * dpr)
  canvas.value.height = Math.round(height * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  fillFlakes()
}

function tryLand(flake: Flake, previousY: number, surface: Surface): boolean {
  const { rect, pile } = surface
  const x = flake.x - rect.left
  if (x < 0 || x > rect.width) return false
  const top = rect.top + pile.surfaceAt(x)
  if (previousY > top || flake.y < top) return false
  pile.land(x, FLAKE_VOLUME)
  return true
}

function updateFlakes(dt: number) {
  const card = surfaces.find((s) => s.kind === 'card')
  for (let i = 0; i < flakes.length; i++) {
    const f = flakes[i]!
    const previousY = f.y
    f.phase += dt
    f.y += f.speed * dt
    f.x += (Math.cos(f.phase) * f.sway + f.push) * dt
    f.push *= Math.exp(-2.5 * dt)

    const surface = f.target ?? card
    if (f.y > height + 10 || (surface && tryLand(f, previousY, surface))) {
      flakes[i] = spawnFlake()
    }
  }
}

function updatePuffs(dt: number) {
  for (const p of puffs) {
    p.vy += 260 * dt
    p.x += p.vx * dt
    p.y += p.vy * dt
    p.life -= dt
  }
  puffs = puffs.filter((p) => p.life > 0)
}

function drawDot(x: number, y: number, size: number, alpha: number) {
  if (!ctx) return
  ctx.globalAlpha = alpha
  ctx.beginPath()
  ctx.arc(x, y, size, 0, Math.PI * 2)
  ctx.fill()
}

function drawPile({ rect, pile, maxHeight }: Surface) {
  if (!ctx || rect.bottom < 0 || rect.top > height + maxHeight) return
  const { heights, drops } = pile
  // Across a cliff, such as the side of a letter, the outline would leave a thin line.
  const isJoined = (bare: number, snowy: number) =>
    Math.abs((drops[bare] ?? Infinity) - drops[snowy]!) < MAX_JOINED_DROP
  const xAt = (i: number) => rect.left + Math.min(i * COLUMN_WIDTH, rect.width)

  ctx.beginPath()
  for (let start = 0; start < heights.length; start++) {
    if (heights[start]! <= 0) continue
    let end = start
    while (end + 1 < heights.length && heights[end + 1]! > 0) end++

    // Bare columns on both sides bring the drift down to the edge.
    const from = isJoined(start - 1, start) ? start - 1 : start
    const to = isJoined(end + 1, end) ? end + 1 : end
    for (let i = from; i <= to; i++) {
      const y = rect.top + drops[i]! - heights[i]!
      if (i === from) ctx.moveTo(xAt(i), y)
      else ctx.lineTo(xAt(i), y)
    }
    for (let i = to; i >= from; i--) {
      ctx.lineTo(xAt(i), rect.top + drops[i]! + Math.min(2, heights[i]! * 0.5))
    }
    ctx.closePath()
    start = end
  }

  const gradient = ctx.createLinearGradient(0, rect.top - SNOW_HEIGHT.card, 0, rect.top + 4)
  gradient.addColorStop(0, '#ffffff')
  gradient.addColorStop(1, '#c3d5ec')
  ctx.globalAlpha = 0.96
  ctx.fillStyle = gradient
  ctx.fill()
}

function draw() {
  if (!ctx) return
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = '#f1f5f9'

  const card = surfaces.find((s) => s.kind === 'card')?.rect
  for (const f of flakes) {
    // Background snow falls behind the card.
    const isBehindCard =
      !f.target &&
      card &&
      f.x > card.left &&
      f.x < card.right &&
      f.y > card.top &&
      f.y < card.bottom
    if (!isBehindCard) drawDot(f.x, f.y, f.size, f.alpha)
  }

  for (const surface of surfaces) drawPile(surface)

  ctx.fillStyle = '#ffffff'
  for (const p of puffs) drawDot(p.x, p.y, p.size, Math.min(1, p.life * 1.6))
  ctx.globalAlpha = 1
}

function tick(time: number) {
  // A background tab stops the frames: do not jump over the missed time.
  const dt = Math.min(0.05, (time - lastTime) / 1000)
  lastTime = time

  if (time - lastScan > SURFACE_SCAN_MS) {
    lastScan = time
    scanSurfaces()
  }
  measureSurfaces()
  updateFlakes(dt)
  updatePuffs(dt)
  draw()
  frame = requestAnimationFrame(tick)
}

function emitPuffs(x: number, y: number, spread: number, volume: number, dx: number) {
  const count = Math.min(MAX_PUFFS - puffs.length, Math.ceil(volume / 14), 24)
  const drift = Math.max(-160, Math.min(160, dx * 8))
  for (let i = 0; i < count; i++) {
    puffs.push({
      x: x + (Math.random() - 0.5) * spread,
      y: y - Math.random() * 6,
      vx: drift * (0.4 + Math.random() * 0.8) + (Math.random() - 0.5) * 70,
      vy: -30 - Math.random() * 80,
      size: 0.8 + Math.random() * 1.6,
      life: 0.5 + Math.random() * 0.6,
    })
  }
}

/** Clears the snow along the cursor path, so quick strokes leave no gaps. */
function sweepSurface(
  { rect, pile, kind, maxHeight }: Surface,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const minY = rect.top - maxHeight - BRUSH_RADIUS / 2
  const maxY = kind === 'text' ? rect.bottom : rect.top + BRUSH_RADIUS
  const dx = to.x - from.x
  const dy = to.y - from.y

  // The part of the path inside the snowy strip, as fractions of the segment.
  let start = 0
  let end = 1
  if (dy === 0) {
    if (from.y < minY || from.y > maxY) return
  } else {
    const a = (minY - from.y) / dy
    const b = (maxY - from.y) / dy
    start = Math.max(0, Math.min(a, b))
    end = Math.min(1, Math.max(a, b))
    if (start > end) return
  }

  const x1 = from.x + dx * start
  const x2 = from.x + dx * end
  const left = Math.min(x1, x2) - BRUSH_RADIUS
  const right = Math.max(x1, x2) + BRUSH_RADIUS
  const removed = pile.sweep(left - rect.left, right - rect.left)
  if (removed > 1) emitPuffs((left + right) / 2, rect.top, right - left, removed, dx)
}

function onPointerMove(event: PointerEvent) {
  const to = { x: event.clientX, y: event.clientY }
  const from = pointer ?? to
  pointer = to

  for (const surface of surfaces) sweepSurface(surface, from, to)

  for (const f of flakes) {
    const dx = f.x - to.x
    const distance = Math.hypot(dx, f.y - to.y)
    if (distance > PUSH_RADIUS) continue
    const force = 1 - distance / PUSH_RADIUS
    f.push = Math.max(-140, Math.min(140, f.push + Math.sign(dx) * force * 40))
  }
}

function forgetPointer() {
  pointer = null
}

onMounted(() => {
  ctx = canvas.value?.getContext('2d') ?? null
  if (!ctx) return
  scanSurfaces()
  measureSurfaces()
  resize()
  // Not the window's resize event: on phones the canvas can change its size after it.
  observer = new ResizeObserver(resize)
  observer.observe(canvas.value!)
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  window.addEventListener('pointerup', onPointerUp, { passive: true })
  document.documentElement.addEventListener('pointerleave', forgetPointer)
  lastTime = performance.now()
  frame = requestAnimationFrame(tick)
})

/** The next touch starts elsewhere and must not be joined to this one. */
function onPointerUp(event: PointerEvent) {
  if (event.pointerType !== 'mouse') forgetPointer()
}

onUnmounted(() => {
  cancelAnimationFrame(frame)
  observer?.disconnect()
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  document.documentElement.removeEventListener('pointerleave', forgetPointer)
})
</script>

<template>
  <canvas ref="canvas" class="snow" aria-hidden="true" />
</template>

<style scoped>
.snow {
  position: fixed;
  inset: 0;
  z-index: 10;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
