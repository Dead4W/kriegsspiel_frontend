import type { vec2 } from '@/engine/types.ts'
import type { camera } from '@/engine/world/camera'

type Rgb = { r: number; g: number; b: number }

type Emitter = {
  seed: number
  /** Number of shots fired so far; the fractional part is progress to the next one. */
  phase: number
  updatedAt: number
}

export type AttackEffectsFrame = {
  ctx: CanvasRenderingContext2D
  cam: camera
  /** Screen size of one base pixel (2 meters at unit size 1). */
  uiScale: number
  opacity: number
  /** The dark theme inverts the whole canvas with a CSS filter. */
  inverted: boolean
}

export type GunfireParams = {
  /** Stable while the same attack goes on. */
  key: string
  from: vec2
  to: vec2
  color: Rgb
  /** 0..1 */
  intensity: number
  /** Off when `from` is only the edge of vision, not the real shooter. */
  muzzle: boolean
  /** Off when `to` is only the edge of vision, not the real target. */
  impact: boolean
}

export type BombardmentParams = {
  key: string
  /** Null when the battery is unknown: only the explosions are drawn. */
  from: vec2 | null
  center: vec2
  /** World pixels. */
  radius: number
  color: Rgb
  /** 0..1 */
  intensity: number
}

/** A way to draw attacks on the map. */
export interface AttackPainter {
  drawGunfire(frame: AttackEffectsFrame, params: GunfireParams): void
  drawBombardment(frame: AttackEffectsFrame, params: BombardmentParams): void
}

const MAX_FRAME_SECONDS = 0.1
const EMITTER_TTL_MS = 1000

/** Everything below is in base pixels, see AttackEffectsFrame.uiScale. */
const UNIT_HALF_FRONT = 11
const UNIT_HALF_DEPTH = 9

/** Same look as the 3D tracers: a solid line covering a share of a very short flight. */
const TRACER_LENGTH_RATIO = 0.24
const TRACER_MIN_SECONDS = 0.14
const TRACER_MAX_SECONDS = 0.22

const MUZZLE_FLASH_SECONDS = 0.11
const MUZZLE_SMOKE_SECONDS = 0.8
const IMPACT_SECONDS = 0.2
const EXPLOSION_SECONDS = 1.3
const SPRITE_SIZE = 64

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const easeOut = (t: number) => 1 - (1 - t) ** 3

function hashString(value: string): number {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash = Math.imul(hash ^ value.charCodeAt(i), 16777619)
  }
  return hash >>> 0
}

/** Stable pseudo-random 0..1, so a shot keeps its shape from frame to frame. */
function random(seed: number, shot: number, salt: number): number {
  let h = seed ^ Math.imul(shot + 1, 374761393) ^ Math.imul(salt + 1, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h = Math.imul(h ^ (h >>> 16), 2246822519)
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296
}

/**
 * Color that the dark theme filter, `invert(1) hue-rotate(180deg)`, turns back
 * into the given one. The filter is its own inverse, so this just applies it.
 */
export function invertForFilter({ r, g, b }: Rgb): Rgb {
  const [ir, ig, ib] = [255 - r, 255 - g, 255 - b]
  const channel = (v: number) => Math.round(Math.min(255, Math.max(0, v)))
  return {
    r: channel(-0.574 * ir + 1.43 * ig + 0.144 * ib),
    g: channel(0.426 * ir + 0.43 * ig + 0.144 * ib),
    b: channel(0.426 * ir + 1.43 * ig - 0.856 * ib),
  }
}

function cssColor(r: number, g: number, b: number, inverted: boolean, alpha = 1): string {
  const color = inverted ? invertForFilter({ r, g, b }) : { r, g, b }
  return `rgba(${color.r},${color.g},${color.b},${alpha})`
}

/** Gradients are baked once: creating them per shot is too slow for big battles. */
function createRadialSprite(stops: [number, string][]): HTMLCanvasElement {
  const sprite = document.createElement('canvas')
  sprite.width = SPRITE_SIZE
  sprite.height = SPRITE_SIZE
  const ctx = sprite.getContext('2d')
  if (!ctx) return sprite
  const c = SPRITE_SIZE / 2
  const gradient = ctx.createRadialGradient(c, c, 0, c, c, c)
  for (const [offset, color] of stops) gradient.addColorStop(offset, color)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE)
  return sprite
}

/** Only fire keeps its real colors in the dark theme: smoke has to turn light to be seen there. */
function createSprites(inverted: boolean) {
  const fire = (r: number, g: number, b: number, alpha: number) => cssColor(r, g, b, inverted, alpha)
  return {
    flash: createRadialSprite([
      [0, fire(255, 255, 240, 1)],
      [0.3, fire(255, 236, 150, 0.95)],
      [0.6, fire(255, 160, 40, 0.5)],
      [1, fire(255, 110, 20, 0)],
    ]),
    fire: createRadialSprite([
      [0, fire(255, 240, 170, 1)],
      [0.35, fire(255, 170, 50, 1)],
      [0.65, fire(226, 82, 20, 0.85)],
      [1, fire(120, 30, 10, 0)],
    ]),
    smoke: createRadialSprite([
      [0, 'rgba(62,58,54,0.85)'],
      [0.5, 'rgba(74,70,66,0.55)'],
      [1, 'rgba(90,86,82,0)'],
    ]),
    powder: createRadialSprite([
      [0, 'rgba(236,234,228,0.9)'],
      [0.5, 'rgba(206,203,196,0.5)'],
      [1, 'rgba(180,176,170,0)'],
    ]),
  }
}

/**
 * Gunfire and explosions. Shots are not stored: each one is derived from the
 * emitter phase, so off-screen attacks cost nothing but the phase update.
 */
export class AttackEffects implements AttackPainter {
  private emitters = new Map<string, Emitter>()
  private sprites = new Map<boolean, ReturnType<typeof createSprites>>()

  /** Forgets attacks that are no longer drawn. Call once per frame. */
  prune(now = performance.now()) {
    for (const [key, emitter] of this.emitters) {
      if (now - emitter.updatedAt > EMITTER_TTL_MS) this.emitters.delete(key)
    }
  }

  drawGunfire(frame: AttackEffectsFrame, params: GunfireParams) {
    const { ctx, cam, uiScale: u } = frame
    const { intensity, color } = params
    if (intensity <= 0) return

    const rate = lerp(2, 26, intensity ** 1.3)
    const emitter = this.advance(params.key, rate)

    const from = cam.worldToScreen(params.from)
    const to = cam.worldToScreen(params.to)
    const dx = to.x - from.x
    const dy = to.y - from.y
    const distance = Math.hypot(dx, dy)
    if (distance < 1 || !this.isVisible(cam, from, to, 30 * u)) return

    const dirX = dx / distance
    const dirY = dy / distance
    const angle = Math.atan2(dy, dx)
    // Do not let the muzzle step over a target standing right next to the shooter.
    const muzzleGap = params.muzzle ? Math.min(UNIT_HALF_DEPTH * u, distance * 0.25) : 0
    const flight = Math.min(TRACER_MAX_SECONDS, Math.max(TRACER_MIN_SECONDS, distance / u / 900))
    const size = lerp(0.8, 1.5, intensity)
    const life = Math.max(
      flight + (params.impact ? IMPACT_SECONDS : 0),
      params.muzzle ? MUZZLE_FLASH_SECONDS : 0,
    )

    ctx.save()
    ctx.lineCap = 'round'
    this.forEachShot(emitter, rate, life, (shot, age) => {
      const startOffset = (random(emitter.seed, shot, 1) * 2 - 1) * UNIT_HALF_FRONT * u
      const endOffset = (random(emitter.seed, shot, 2) * 2 - 1) * UNIT_HALF_FRONT * u
      const ax = from.x + dirX * muzzleGap - dirY * startOffset
      const ay = from.y + dirY * muzzleGap + dirX * startOffset
      const bx = to.x - dirY * endOffset
      const by = to.y + dirX * endOffset

      if (params.muzzle) this.drawMuzzleFlash(frame, ax, ay, angle, age, size)

      if (age < flight) {
        this.drawTracer(frame, ax, ay, bx, by, age / flight, size, color)
      } else if (params.impact && age < flight + IMPACT_SECONDS) {
        this.drawImpact(frame, bx, by, (age - flight) / IMPACT_SECONDS, size, emitter.seed, shot)
      }
    })
    ctx.restore()
  }

  drawBombardment(frame: AttackEffectsFrame, params: BombardmentParams) {
    const { ctx, cam, uiScale: u } = frame
    const { intensity } = params
    if (intensity <= 0) return

    const rate = lerp(0.5, 5, intensity ** 1.3)
    const emitter = this.advance(params.key, rate)

    const center = cam.worldToScreen(params.center)
    const from = params.from ? cam.worldToScreen(params.from) : null
    const radius = params.radius * cam.zoom
    const distance = from ? Math.hypot(center.x - from.x, center.y - from.y) : 0
    const arc = Math.min(distance * 0.22, 130 * u)
    if (!this.isVisible(cam, from ?? center, center, radius + arc + 40 * u)) return

    const flight = from ? Math.min(1.8, Math.max(0.5, distance / u / 650)) : 0
    const size = lerp(0.75, 1.7, intensity)

    ctx.save()
    ctx.lineCap = 'round'
    this.forEachShot(emitter, rate, flight + EXPLOSION_SECONDS, (shot, age) => {
      const spread = Math.sqrt(random(emitter.seed, shot, 1)) * radius
      const spreadAngle = random(emitter.seed, shot, 2) * Math.PI * 2
      const x = center.x + Math.cos(spreadAngle) * spread
      const y = center.y + Math.sin(spreadAngle) * spread

      if (from) {
        const gap = Math.min(UNIT_HALF_DEPTH * u, distance * 0.25)
        const angle = Math.atan2(y - from.y, x - from.x)
        const ax = from.x + Math.cos(angle) * gap
        const ay = from.y + Math.sin(angle) * gap
        this.drawMuzzle(frame, ax, ay, angle, age, size * 1.5)
        if (age < flight) {
          this.drawShell(frame, ax, ay, x, y, age / flight, arc, size, params.color)
        }
      }
      if (age >= flight) {
        const variation = lerp(0.8, 1.2, random(emitter.seed, shot, 3))
        this.drawExplosion(
          frame,
          x,
          y,
          (age - flight) / EXPLOSION_SECONDS,
          size * variation,
          emitter.seed,
          shot,
        )
      }
    })
    ctx.restore()
  }

  // =============================
  // SHOT TIMELINE
  // =============================

  private advance(key: string, rate: number): Emitter {
    const now = performance.now()
    let emitter = this.emitters.get(key)
    if (!emitter) {
      const seed = hashString(key)
      // Random start keeps units that got the same order from firing in sync.
      emitter = { seed, phase: random(seed, 0, 0), updatedAt: now }
      this.emitters.set(key, emitter)
      return emitter
    }
    const dt = Math.min(MAX_FRAME_SECONDS, Math.max(0, (now - emitter.updatedAt) / 1000))
    emitter.phase += dt * rate
    emitter.updatedAt = now
    return emitter
  }

  private forEachShot(
    emitter: Emitter,
    rate: number,
    life: number,
    draw: (shot: number, age: number) => void,
  ) {
    const newest = Math.floor(emitter.phase)
    // One extra shot covers the delay below. Shot 0 is the moment the attack began.
    const oldest = Math.max(1, Math.floor(emitter.phase - life * rate) - 1)
    for (let shot = oldest; shot <= newest; shot++) {
      const delay = random(emitter.seed, shot, 0) * 0.9
      const age = (emitter.phase - shot - delay) / rate
      if (age >= 0 && age < life) draw(shot, age)
    }
  }

  private isVisible(cam: camera, a: vec2, b: vec2, margin: number): boolean {
    return (
      Math.max(a.x, b.x) + margin >= 0 &&
      Math.max(a.y, b.y) + margin >= 0 &&
      Math.min(a.x, b.x) - margin <= cam.viewport.x &&
      Math.min(a.y, b.y) - margin <= cam.viewport.y
    )
  }

  // =============================
  // PARTS
  // =============================

  private drawSprite(
    frame: AttackEffectsFrame,
    name: keyof ReturnType<typeof createSprites>,
    x: number,
    y: number,
    radius: number,
    alpha: number,
  ) {
    if (alpha <= 0 || radius <= 0) return
    let sprites = this.sprites.get(frame.inverted)
    if (!sprites) {
      sprites = createSprites(frame.inverted)
      this.sprites.set(frame.inverted, sprites)
    }
    frame.ctx.globalAlpha = Math.min(1, alpha) * frame.opacity
    frame.ctx.drawImage(sprites[name], x - radius, y - radius, radius * 2, radius * 2)
  }

  private drawMuzzle(
    frame: AttackEffectsFrame,
    x: number,
    y: number,
    angle: number,
    age: number,
    size: number,
  ) {
    if (age >= MUZZLE_SMOKE_SECONDS) return
    const { uiScale: u } = frame
    const dirX = Math.cos(angle)
    const dirY = Math.sin(angle)

    const smoke = age / MUZZLE_SMOKE_SECONDS
    const drift = (2 + 7 * easeOut(smoke)) * size * u
    this.drawSprite(
      frame,
      'powder',
      x + dirX * drift,
      y + dirY * drift,
      (2 + 4.5 * easeOut(smoke)) * size * u,
      (1 - smoke) * 0.7,
    )

    this.drawMuzzleFlash(frame, x, y, angle, age, size)
  }

  private drawMuzzleFlash(
    frame: AttackEffectsFrame,
    x: number,
    y: number,
    angle: number,
    age: number,
    size: number,
  ) {
    if (age >= MUZZLE_FLASH_SECONDS) return
    const alpha = 1 - (age / MUZZLE_FLASH_SECONDS) ** 2
    const radius = size * frame.uiScale
    this.drawSprite(frame, 'flash', x, y, 4.5 * radius, alpha)
    this.drawSprite(
      frame,
      'flash',
      x + Math.cos(angle) * 3 * radius,
      y + Math.sin(angle) * 3 * radius,
      3 * radius,
      alpha,
    )
  }

  private drawTracer(
    frame: AttackEffectsFrame,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    t: number,
    size: number,
    { r, g, b }: Rgb,
  ) {
    const { ctx, uiScale: u, opacity } = frame
    const tail = Math.max(0, t - TRACER_LENGTH_RATIO)
    ctx.globalAlpha = opacity
    ctx.strokeStyle = `rgb(${r},${g},${b})`
    ctx.lineWidth = Math.max(2, 2 * size * u)
    ctx.beginPath()
    ctx.moveTo(ax + (bx - ax) * tail, ay + (by - ay) * tail)
    ctx.lineTo(ax + (bx - ax) * t, ay + (by - ay) * t)
    ctx.stroke()
  }

  private drawImpact(
    frame: AttackEffectsFrame,
    x: number,
    y: number,
    t: number,
    size: number,
    seed: number,
    shot: number,
  ) {
    const { ctx, uiScale: u, opacity } = frame
    const fade = 1 - t
    this.drawSprite(frame, 'flash', x, y, 2.8 * size * u, fade)
    ctx.globalAlpha = fade * opacity
    ctx.strokeStyle = cssColor(255, 196, 84, frame.inverted)
    ctx.lineWidth = Math.max(0.6, 0.6 * size * u)
    ctx.beginPath()
    for (let i = 0; i < 3; i++) {
      const angle = random(seed, shot, 10 + i) * Math.PI * 2
      const reach = (2 + 4.5 * t) * size * u
      ctx.moveTo(x + Math.cos(angle) * reach * 0.5, y + Math.sin(angle) * reach * 0.5)
      ctx.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach)
    }
    ctx.stroke()
  }

  /** Shell on a high arc: it is lifted towards the top of the screen, the shadow stays on the ground. */
  private drawShell(
    frame: AttackEffectsFrame,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    t: number,
    arc: number,
    size: number,
    { r, g, b }: Rgb,
  ) {
    const { ctx, uiScale: u, opacity } = frame
    const lift = (k: number) => 4 * arc * k * (1 - k)
    const at = (k: number): [number, number] => [ax + (bx - ax) * k, ay + (by - ay) * k - lift(k)]
    const radius = Math.max(1.2, 1.5 * size * u)

    ctx.globalAlpha = 0.25 * opacity
    ctx.fillStyle = 'black'
    ctx.beginPath()
    ctx.arc(ax + (bx - ax) * t, ay + (by - ay) * t, radius, 0, Math.PI * 2)
    ctx.fill()

    const steps = 6
    const tail = 0.16
    ctx.lineCap = 'butt'
    ctx.strokeStyle = `rgb(${r},${g},${b})`
    for (let i = 0; i < steps; i++) {
      const start = Math.max(0, t - tail * (1 - i / steps))
      const end = Math.max(0, t - tail * (1 - (i + 1) / steps))
      if (end <= start) continue
      const strength = (i + 1) / steps
      ctx.globalAlpha = strength * 0.75 * opacity
      ctx.lineWidth = radius * 1.4 * strength
      ctx.beginPath()
      ctx.moveTo(...at(start))
      ctx.lineTo(...at(end))
      ctx.stroke()
    }
    ctx.lineCap = 'round'

    const [x, y] = at(t)
    ctx.globalAlpha = opacity
    ctx.fillStyle = 'rgb(38,34,32)'
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
  }

  private drawExplosion(
    frame: AttackEffectsFrame,
    x: number,
    y: number,
    t: number,
    size: number,
    seed: number,
    shot: number,
  ) {
    const { ctx, uiScale: u, opacity } = frame
    const radius = Math.max(3, 9 * size * u)

    // Smoke: a few puffs that spread out and rise.
    const smokeGrow = easeOut(t)
    const smokeAlpha = Math.min(1, t * 8) * (1 - t) * 0.85
    for (let i = 0; i < 4; i++) {
      const angle = random(seed, shot, 20 + i) * Math.PI * 2
      const reach = radius * smokeGrow * lerp(0.35, 0.8, random(seed, shot, 30 + i))
      this.drawSprite(
        frame,
        'smoke',
        x + Math.cos(angle) * reach,
        y + Math.sin(angle) * reach - radius * 0.5 * t,
        radius * lerp(0.4, 0.95, smokeGrow),
        smokeAlpha,
      )
    }

    // Fireball.
    if (t < 0.38) {
      const k = t / 0.38
      this.drawSprite(frame, 'fire', x, y, radius * lerp(0.4, 1, easeOut(k)), 1 - k ** 2)
    }

    // Shock ring.
    if (t < 0.25) {
      const k = t / 0.25
      ctx.globalAlpha = (1 - k) * 0.6 * opacity
      ctx.strokeStyle = cssColor(255, 232, 180, frame.inverted)
      ctx.lineWidth = Math.max(0.6, 1.4 * (1 - k) * size * u)
      ctx.beginPath()
      ctx.arc(x, y, radius * lerp(0.5, 1.6, easeOut(k)), 0, Math.PI * 2)
      ctx.stroke()
    }

    // Debris.
    if (t < 0.45) {
      const k = t / 0.45
      ctx.globalAlpha = (1 - k) * opacity
      ctx.strokeStyle = cssColor(255, 168, 60, frame.inverted)
      ctx.lineWidth = Math.max(0.7, 0.8 * size * u)
      ctx.beginPath()
      for (let i = 0; i < 7; i++) {
        const angle = ((i + random(seed, shot, 40 + i)) / 7) * Math.PI * 2
        const reach = radius * lerp(1, 2, random(seed, shot, 50 + i)) * easeOut(k)
        const tail = Math.max(0, reach - radius * 0.35 * (1 - k))
        ctx.moveTo(x + Math.cos(angle) * tail, y + Math.sin(angle) * tail)
        ctx.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach)
      }
      ctx.stroke()
    }

    // Initial flash.
    if (t < 0.1) {
      this.drawSprite(frame, 'flash', x, y, radius * 1.5, 1 - t / 0.1)
    }
  }
}
