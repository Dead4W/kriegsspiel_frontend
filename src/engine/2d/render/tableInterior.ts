import { visibleFaces } from '@/engine/world/dieRotation'
import { position } from '@/engine/world/deskMotion'
import { dieSpots, type ToyFrame } from '@/engine/world/tableToys'
import { cannonRecoil, MUZZLE, shotFrames } from '@/engine/world/cannonShot'
import {
  blockColor,
  blocks,
  CAT_RADIUS,
  catPlace,
  isPresent,
  type Block,
} from '@/engine/world/toyCatalog'
import type { world } from '@/engine/world/world'
import type { camera } from '@/engine/world/camera'
import { CLIENT_SETTING_KEYS } from '@/enums/clientSettingsKeys'
import {
  getActiveZoneRects,
  isActiveZoneViewRestricted,
  type SpawnRect,
} from '@/game/planningSpawns'
import {
  BOOK_COLORS,
  buildWoodTile,
  createRandom,
  drawCommandDesk,
  FLOOR_WOOD,
  PAPER_MARGIN,
  ROOM_MARGIN_X,
  ROOM_MARGIN_Y,
  TABLE_MARGIN_X,
  TABLE_MARGIN_Y,
  TABLE_WOOD,
  UNITS_PER_MAP_SIDE,
  type Wood,
} from '@/engine/tableRoom'
import { invertForFilter } from './unitlayer/attackEffects'

/**
 * Интерьер вокруг карты: карта лежит на столе, стол стоит в кабинете.
 */
const WALL = 7

const TILE_SIZES = [1024, 512, 256, 128]
// В тёмной теме в кабинете вечер.
const DARK_THEME_DIM = 0.6

type Rect = { x: number; y: number; w: number; h: number }
/** Листы карты, лежащие на столе: вся карта или отдельные активные зоны. */
function getMapSheets(w: world): SpawnRect[] {
  const zones = isActiveZoneViewRestricted(w.stage) ? getActiveZoneRects() : []
  return zones.length ? zones : [{ from: { x: 0, y: 0 }, to: w.camera.worldSize }]
}

/** Экран целиком внутри одного листа: интерьер не виден, рисовать нечего. */
export function isViewInsideSheet(cam: camera, sheets: SpawnRect[]): boolean {
  const from = cam.screenToWorld({ x: 0, y: 0 })
  const to = cam.screenToWorld(cam.viewport)
  return sheets.some(
    (s) => from.x >= s.from.x && from.y >= s.from.y && to.x <= s.to.x && to.y <= s.to.y,
  )
}

/** Держит слои, которые красят весь экран, в пределах карты, чтобы не задеть стол. */
export function buildMapSheetClipPath(cam: camera): Path2D {
  const from = cam.worldToScreen({ x: 0, y: 0 })
  const path = new Path2D()
  path.rect(from.x, from.y, cam.worldSize.x * cam.zoom, cam.worldSize.y * cam.zoom)
  return path
}

export class TableInterior {
  private toys!: ToyFrame
  private dark = false
  private tiles = new Map<string, HTMLCanvasElement[]>()
  private view: Rect = { x: 0, y: 0, w: 0, h: 0 }
  // Физических пикселей в одной единице комнаты.
  private pixelsPerUnit = 1
  // Юниты двигаются каждый кадр, а стол меняется только вместе с камерой.
  private cache: HTMLCanvasElement | null = null
  private cacheKey = ''

  draw(ctx: CanvasRenderingContext2D, w: world) {
    const cam = w.camera
    const sheets = getMapSheets(w)
    if (isViewInsideSheet(cam, sheets)) return

    const dpr = window.devicePixelRatio || 1
    const width = Math.max(1, Math.floor(cam.viewport.x * dpr))
    const height = Math.max(1, Math.floor(cam.viewport.y * dpr))
    this.dark = Boolean(window.CLIENT_SETTINGS[CLIENT_SETTING_KEYS.DARK_THEME])
    this.toys = w.tableToys.frame()
    const key = JSON.stringify([
      this.toys,
      cam.pos,
      cam.zoom,
      cam.bounds,
      width,
      height,
      this.dark,
      sheets,
    ])

    this.cache ??= document.createElement('canvas')
    if (key !== this.cacheKey) {
      if (this.cache.width !== width) this.cache.width = width
      if (this.cache.height !== height) this.cache.height = height
      const cacheCtx = this.cache.getContext('2d')
      if (!cacheCtx) return
      cacheCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      this.paint(cacheCtx, cam, sheets, dpr)
      this.cacheKey = key
    }
    ctx.drawImage(this.cache, 0, 0, width / dpr, height / dpr)
  }

  private paint(ctx: CanvasRenderingContext2D, cam: camera, sheets: SpawnRect[], dpr: number) {
    const { min, max } = cam.bounds
    const unit = Math.max(max.x - min.x, max.y - min.y) / UNITS_PER_MAP_SIDE
    if (!(unit > 0)) return

    const center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 }
    const origin = cam.worldToScreen(center)
    const scale = cam.zoom * unit
    this.pixelsPerUnit = scale * dpr
    this.view = {
      x: -origin.x / scale,
      y: -origin.y / scale,
      w: cam.viewport.x / scale,
      h: cam.viewport.y / scale,
    }

    const tw = (max.x - min.x) / unit / 2 + TABLE_MARGIN_X
    const th = (max.y - min.y) / unit / 2 + TABLE_MARGIN_Y

    ctx.save()
    ctx.translate(origin.x, origin.y)
    ctx.scale(scale, scale)

    this.drawRoom(ctx, tw, th)
    this.drawTable(ctx, tw, th)
    drawCommandDesk(ctx, tw, th, (hex, alpha) => this.color(hex, alpha))
    this.drawTableItems(ctx, tw, th)
    this.drawLight(ctx, tw, th)
    for (const sheet of sheets) {
      this.drawSheet(ctx, {
        x: (sheet.from.x - center.x) / unit,
        y: (sheet.from.y - center.y) / unit,
        w: (sheet.to.x - sheet.from.x) / unit,
        h: (sheet.to.y - sheet.from.y) / unit,
      })
    }

    ctx.restore()
  }

  // ===== Комната =====

  private drawRoom(ctx: CanvasRenderingContext2D, tw: number, th: number) {
    const rw = tw + ROOM_MARGIN_X
    const rh = th + ROOM_MARGIN_Y

    ctx.fillStyle = this.color('#0d0a08')
    ctx.fillRect(this.view.x, this.view.y, this.view.w, this.view.h)
    ctx.fillStyle = this.color('#2b2f2a')
    ctx.fillRect(-rw - WALL, -rh - WALL, (rw + WALL) * 2, (rh + WALL) * 2)
    this.fillWood(ctx, FLOOR_WOOD, 64, { x: -rw, y: -rh, w: rw * 2, h: rh * 2 })

    // Плинтус
    ctx.strokeStyle = this.color('#1c130c')
    ctx.lineWidth = 1.6
    ctx.strokeRect(-rw, -rh, rw * 2, rh * 2)

    this.drawRug(ctx, tw + 32, th + 28)

    for (const side of [-1, 1]) {
      const shelfWidth = Math.min(62, rw * 0.7)
      this.at(ctx, side * rw * 0.5, -rh + 6, shelfWidth, 0, () =>
        this.drawBookshelf(ctx, shelfWidth, side + 5),
      )
      this.at(ctx, side * (rw - 13), rh - 13, 18, 0, () => this.drawPlant(ctx))
    }

    this.drawChairRow(ctx, tw, (x) => [x, -th - 5, 0])
    this.drawChairRow(ctx, tw, (x) => [x, th + 5, Math.PI])
    this.drawChairRow(ctx, th, (y) => [-tw - 5, y, -Math.PI / 2])
    this.drawChairRow(ctx, th, (y) => [tw + 5, y, Math.PI / 2])
  }

  private drawRug(ctx: CanvasRenderingContext2D, hw: number, hh: number) {
    this.shadowRect(ctx, { x: -hw, y: -hh, w: hw * 2, h: hh * 2 }, 1, 0.8)
    const bands: Array<[number, string]> = [
      [0, '#4f2723'],
      [2.5, '#9a7c4c'],
      [3.3, '#2d3540'],
      [8, '#9a7c4c'],
      [8.8, '#5d2c27'],
    ]
    for (const [inset, color] of bands) {
      ctx.fillStyle = this.color(color)
      ctx.fillRect(-hw + inset, -hh + inset, (hw - inset) * 2, (hh - inset) * 2)
    }

    // Ромбы по кайме
    const mid = 5.65
    ctx.fillStyle = this.color('#8a6f48')
    ctx.beginPath()
    const diamond = (x: number, y: number) => {
      ctx.moveTo(x, y - 1.3)
      ctx.lineTo(x + 1.3, y)
      ctx.lineTo(x, y + 1.3)
      ctx.lineTo(x - 1.3, y)
      ctx.closePath()
    }
    const countX = Math.round(((hw - mid) * 2) / 6)
    const countY = Math.round(((hh - mid) * 2) / 6)
    for (let i = 0; i <= countX; i += 1) {
      const x = -hw + mid + ((hw - mid) * 2 * i) / countX
      diamond(x, -hh + mid)
      diamond(x, hh - mid)
    }
    for (let i = 1; i < countY; i += 1) {
      const y = -hh + mid + ((hh - mid) * 2 * i) / countY
      diamond(-hw + mid, y)
      diamond(hw - mid, y)
    }
    ctx.fill()
  }

  private drawChairRow(
    ctx: CanvasRenderingContext2D,
    half: number,
    place: (offset: number) => [number, number, number],
  ) {
    const count = Math.max(1, Math.round(half / 28))
    for (let i = 0; i < count; i += 1) {
      const [x, y, angle] = place(-half + (half * 2 * (i + 0.5)) / count)
      this.at(ctx, x, y, 14, angle, () => {
        this.shadowRect(ctx, { x: -8, y: -8, w: 16, h: 16 }, 1, 2)
        this.fillRound(ctx, { x: -8, y: -7, w: 16, h: 15 }, 2, '#4a2e1a')
        this.fillRound(ctx, { x: -6.6, y: -5, w: 13.2, h: 12 }, 2, '#35503f')
        this.fillRound(ctx, { x: -8.6, y: -9.5, w: 17.2, h: 3.4 }, 1.6, '#5f3c22')
        this.fillRound(ctx, { x: -7.8, y: -9, w: 15.6, h: 0.8 }, 0.4, '#7d5533')
      })
    }
  }

  private drawBookshelf(ctx: CanvasRenderingContext2D, width: number, seed: number) {
    const random = createRandom(seed * 977)
    const left = -width / 2
    this.shadowRect(ctx, { x: left, y: -6, w: width, h: 12 }, 1.6, 0.5)
    this.fillRound(ctx, { x: left, y: -6, w: width, h: 12 }, 0.5, '#4a2e1a')
    this.fillRound(ctx, { x: left + 1, y: -5, w: width - 2, h: 10 }, 0.2, '#1d130b')
    for (let x = left + 1.4; x < width / 2 - 3; ) {
      const thickness = 1.2 + random() * 1.4
      const depth = 6 + random() * 2.8
      const color = BOOK_COLORS[Math.floor(random() * BOOK_COLORS.length)]!
      this.fillRound(ctx, { x, y: 4.6 - depth, w: thickness, h: depth }, 0.2, color)
      x += thickness + 0.15 + (random() > 0.9 ? 2 : 0)
    }
  }

  private drawPlant(ctx: CanvasRenderingContext2D) {
    this.disc(ctx, 1.5, 1.8, 7, '#000000', 0.3)
    this.disc(ctx, 0, 0, 6, '#8a5236')
    this.disc(ctx, 0, 0, 5, '#2a1c12')
    for (let i = 0; i < 11; i += 1) {
      const length = 8 + (i % 3) * 1.6
      ctx.save()
      ctx.rotate((i / 11) * Math.PI * 2)
      ctx.fillStyle = this.color(i % 2 ? '#3f6138' : '#527544')
      ctx.beginPath()
      ctx.ellipse(length / 2, 0, length / 2, 1.5, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }

  // ===== Стол =====

  private drawTable(ctx: CanvasRenderingContext2D, tw: number, th: number) {
    const table = { x: -tw, y: -th, w: tw * 2, h: th * 2 }
    this.shadowRect(ctx, table, 4, 2.5)
    this.fillRound(ctx, table, 2.5, '#3a2314')
    this.fillRound(
      ctx,
      { x: -tw + 0.5, y: -th + 0.5, w: tw * 2 - 1, h: th * 2 - 1 },
      2.2,
      '#84572f',
    )
    this.fillWood(ctx, TABLE_WOOD, 50, {
      x: -tw + 1.5,
      y: -th + 1.5,
      w: tw * 2 - 3,
      h: th * 2 - 3,
    })
    ctx.strokeStyle = this.color('#2c1a0e', 0.7)
    ctx.lineWidth = 0.3
    ctx.strokeRect(-tw + 1.5, -th + 1.5, tw * 2 - 3, th * 2 - 3)
  }

  private drawTableItems(ctx: CanvasRenderingContext2D, tw: number, th: number) {
    const x = tw - TABLE_MARGIN_X / 2
    const y = th - TABLE_MARGIN_Y / 2

    this.at(ctx, -x, -y, 9, 0, () => this.drawLamp(ctx))
    this.at(ctx, x, -y + 1, 13, 0.18, () => this.drawBooks(ctx))
    this.at(ctx, -x, y - 2, 14, -0.14, () => this.drawLetter(ctx))

    // Мелочи на длинных сторонах; у узкой карты боковым не хватит места.
    this.at(ctx, -tw * 0.25, y + 1, 20, 0.05, () => this.drawRuler(ctx))
    this.at(ctx, tw * 0.2, -y, 20, -0.05, () => this.drawScrolls(ctx))
    const desk = { tw, th }
    if (isPresent(desk, 'cat')) {
      const cat = catPlace(desk)
      this.at(ctx, cat.x, cat.y, CAT_RADIUS + 6, 0, () => this.drawCat(ctx))
    }
    if (isPresent(desk, 'cup')) {
      const cup = position(this.toys, desk, 'cup')
      this.at(ctx, cup.x, cup.y, 8, 0, () => this.drawCup(ctx))
    }
    const compass = position(this.toys, desk, 'compass')
    this.at(ctx, compass.x, compass.y, 9, 0.4, () => this.drawCompass(ctx))
    for (const item of ['die1', 'die2'] as const) {
      const p = position(this.toys, desk, item)
      this.at(ctx, p.x, p.y, 4, 0, () => this.drawDie(ctx, item))
    }
    for (const item of blocks) {
      const p = position(this.toys, desk, item)
      const angle = (this.toys[item].angle * Math.PI) / 180
      this.at(ctx, p.x, p.y, 3, angle, () => this.drawTroopBlock(ctx, item))
    }
    const coin = position(this.toys, desk, 'coin')
    this.at(ctx, coin.x, coin.y, 5, 0, () => this.drawCoin(ctx))
    const cannon = position(this.toys, desk, 'cannon')
    const aim = (this.toys.cannon.angle * Math.PI) / 180
    const shots = shotFrames(this.toys, desk)
    for (const { x: sx, y: sy, angle, ball } of shots) {
      if (ball === null) continue
      const turn = (angle * Math.PI) / 180
      const at = { x: sx + Math.cos(turn) * ball, y: sy + Math.sin(turn) * ball }
      this.at(ctx, at.x, at.y, 2, 0, () => {
        this.disc(ctx, 0.25, 0.35, 0.7, '#000000', 0.3)
        this.disc(ctx, 0, 0, 0.65, '#23262b')
      })
    }
    this.at(ctx, cannon.x, cannon.y, 7, aim, () => this.drawCannon(ctx))
    for (const shot of shots) {
      const turn = (shot.angle * Math.PI) / 180
      this.at(ctx, shot.x, shot.y, 18, turn, () => this.drawSmoke(ctx, shot.smoke))
    }
  }

  private drawLamp(ctx: CanvasRenderingContext2D) {
    this.disc(ctx, 1, 1.2, 5.6, '#000000', 0.35)
    this.disc(ctx, 0, 0, 5.4, '#7a5b2a')
    this.disc(ctx, 0, 0, 4.7, '#a98444')
    if (!this.toys.lamp) {
      this.disc(ctx, 0, 0, 3.4, '#493622')
      return
    }
    this.disc(ctx, 0, 0, 3.4, '#d9bd83')
    this.disc(ctx, 0, 0, 2.1, '#f2dfb4')
    this.disc(ctx, 0, 0, 1, '#fbf3df')
  }

  private drawBooks(ctx: CanvasRenderingContext2D) {
    const book = (width: number, height: number, angle: number, color: string) => {
      ctx.save()
      ctx.rotate(angle)
      const cover = { x: -width / 2, y: -height / 2, w: width, h: height }
      this.shadowRect(ctx, cover, 0.7, 0.4)
      this.fillRound(ctx, { ...cover, x: cover.x + 0.3, y: cover.y + 0.4 }, 0.3, '#cfc3a2')
      this.fillRound(ctx, cover, 0.4, color)
      ctx.strokeStyle = this.color('#a98c52', 0.8)
      ctx.lineWidth = 0.18
      ctx.strokeRect(cover.x + 1.8, cover.y + 0.8, width - 2.6, height - 1.6)
      ctx.restore()
    }
    book(15, 11, 0, '#2c3c58')
    book(13, 9.5, -0.28, '#6e2b28')
    book(10, 7.5, 0.12, '#2f4a3a')
  }

  private drawCompass(ctx: CanvasRenderingContext2D) {
    this.disc(ctx, 0.8, 1, 6, '#000000', 0.35)
    this.disc(ctx, 0, 0, 5.8, '#8d6b34')
    this.disc(ctx, 0, 0, 5.1, '#b8944f')
    this.disc(ctx, 0, 0, 4.6, '#e2d8bc')
    ctx.strokeStyle = this.color('#3a2f22')
    ctx.lineWidth = 0.16
    ctx.beginPath()
    for (let i = 0; i < 16; i += 1) {
      const angle = (i * Math.PI) / 8
      const inner = i % 4 ? 3.9 : 3.3
      ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner)
      ctx.lineTo(Math.cos(angle) * 4.3, Math.sin(angle) * 4.3)
    }
    ctx.stroke()
    ctx.rotate(this.toys.needle)
    for (const [tip, color] of [
      [-3.5, '#8f3a34'],
      [3.5, '#33415a'],
    ] as const) {
      ctx.fillStyle = this.color(color)
      ctx.beginPath()
      ctx.moveTo(-0.6, 0)
      ctx.lineTo(0, tip)
      ctx.lineTo(0.6, 0)
      ctx.closePath()
      ctx.fill()
    }
    this.disc(ctx, 0, 0, 0.45, '#8d6b34')
  }

  private drawLetter(ctx: CanvasRenderingContext2D) {
    const page = { x: -6.5, y: -5, w: 11, h: 13 }
    this.shadowRect(ctx, page, 0.5, 0.2)
    this.fillRound(ctx, page, 0.2, '#d8ccab')
    ctx.strokeStyle = this.color('#4a3f30', 0.65)
    ctx.lineWidth = 0.16
    ctx.beginPath()
    for (let i = 0; i < 8; i += 1) {
      const y = page.y + 2 + i * 1.2
      ctx.moveTo(page.x + 1.2, y)
      ctx.lineTo(page.x + (i === 7 ? 5 : 9.2 + (i % 3) * 0.3), y)
    }
    ctx.stroke()

    const { face: sealed, remaining: stamping } = this.toys.letter
    if (sealed) {
      const size = 1 + stamping * 1.2
      for (const [radius, color] of [
        [1.45, '#651a15'],
        [1.25, '#b33723'],
        [0.9, '#852119'],
      ] as const) {
        this.disc(ctx, 2.4, 6, radius * size, color, 1 - stamping * 0.8)
      }
    }

    // Чернильница и перо
    this.disc(ctx, 7.5, -3.4, 2, '#000000', 0.35)
    this.disc(ctx, 7, -4, 2, '#39424c')
    this.disc(ctx, 7, -4, 1.2, '#11151c')
    ctx.save()
    ctx.translate(2.5, 4)
    ctx.rotate(-0.95)
    ctx.fillStyle = this.color('#e6e0d2')
    ctx.beginPath()
    ctx.moveTo(-4, 0)
    ctx.quadraticCurveTo(3, -2, 8, -0.6)
    ctx.quadraticCurveTo(4, 1.2, -4, 0)
    ctx.fill()
    ctx.strokeStyle = this.color('#6b5c48')
    ctx.lineWidth = 0.18
    ctx.beginPath()
    ctx.moveTo(-5, 0.1)
    ctx.lineTo(7, -0.5)
    ctx.stroke()
    ctx.restore()
  }

  private drawRuler(ctx: CanvasRenderingContext2D) {
    const body = { x: -17, y: -1.5, w: 34, h: 3 }
    this.shadowRect(ctx, body, 0.4, 0.2)
    this.fillRound(ctx, body, 0.2, '#b99258')
    ctx.strokeStyle = this.color('#3a2a18')
    ctx.lineWidth = 0.12
    ctx.beginPath()
    for (let i = 0; i <= 64; i += 1) {
      const x = -16 + i * 0.5
      ctx.moveTo(x, -1.5)
      ctx.lineTo(x, i % 8 ? -0.9 : -0.2)
    }
    ctx.stroke()
  }

  private drawTroopBlock(ctx: CanvasRenderingContext2D, item: Block) {
    const body = { x: -2, y: -1, w: 4, h: 2 }
    this.shadowRect(ctx, body, 0.45, 0.15)
    this.fillRound(ctx, body, 0.15, blockColor(item))
    ctx.strokeStyle = this.color('#e6dfcf', 0.8)
    ctx.lineWidth = 0.15
    ctx.strokeRect(-1.6, -0.6, 3.2, 1.2)
  }

  private drawCoin(ctx: CanvasRenderingContext2D) {
    const { face, remaining } = this.toys.coin
    const turn = Math.cos(remaining ** 2 * Math.PI * 6)
    const lift = Math.sin(remaining * Math.PI)
    this.disc(ctx, 0.25 + lift * 1.5, 0.35 + lift * 2, 1.6, '#000000', 0.35 - lift * 0.15)
    const size = 1 + lift * 0.5
    // В полёте монета видна то одной, то другой стороной.
    const heads = turn > 0 ? face === 1 : face === 0
    ctx.scale(size, size * Math.max(0.08, Math.abs(turn)))
    this.disc(ctx, 0, 0, 1.6, '#8d6b34')
    this.disc(ctx, 0, 0, 1.42, '#d9b45c')
    this.disc(ctx, 0, 0, 1.14, '#c39a44')
    ctx.fillStyle = this.color('#6b4d1e')
    ctx.beginPath()
    if (heads) {
      for (let i = 0; i < 10; i += 1) {
        const radius = i % 2 ? 0.38 : 0.95
        const angle = (i * Math.PI) / 5 - Math.PI / 2
        ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius)
      }
    } else {
      ctx.rotate(Math.PI / 4)
      ctx.rect(-0.16, -0.85, 0.32, 1.7)
      ctx.rect(-0.85, -0.16, 1.7, 0.32)
    }
    ctx.fill()
  }

  private drawCannon(ctx: CanvasRenderingContext2D) {
    ctx.save()
    ctx.translate(-cannonRecoil(this.toys), 0)
    this.shadowRect(ctx, { x: -3.4, y: -1.7, w: 6.6, h: 3.4 }, 0.6, 0.5)
    this.fillRound(ctx, { x: -4.2, y: -0.45, w: 4.6, h: 0.9 }, 0.3, '#5f3c22')
    this.fillRound(ctx, { x: -0.25, y: -2, w: 0.5, h: 4 }, 0.1, '#3a2f22')
    for (const side of [-1, 1]) {
      this.fillRound(ctx, { x: -1.7, y: side * 1.8 - 0.3, w: 3.4, h: 0.6 }, 0.2, '#4a2e1a')
      this.fillRound(ctx, { x: -0.4, y: side * 1.8 - 0.35, w: 0.8, h: 0.7 }, 0.2, '#a98444')
    }
    ctx.fillStyle = this.color('#a98444')
    ctx.beginPath()
    ctx.moveTo(-1.8, -1)
    ctx.lineTo(3.5, -0.62)
    ctx.lineTo(3.5, 0.62)
    ctx.lineTo(-1.8, 1)
    ctx.closePath()
    ctx.fill()
    this.disc(ctx, -1.9, 0, 0.9, '#8d6b34')
    this.fillRound(ctx, { x: 3.1, y: -0.85, w: 0.7, h: 1.7 }, 0.2, '#8d6b34')
    this.fillRound(ctx, { x: 0.2, y: -0.92, w: 0.4, h: 1.84 }, 0.1, '#d6ae65')
    ctx.restore()
  }

  private drawSmoke(ctx: CanvasRenderingContext2D, elapsed: number) {
    if (elapsed >= 1) return
    if (elapsed < 0.1) {
      this.disc(ctx, MUZZLE + 0.8, 0, 2, '#ffb14a', 0.8)
      this.disc(ctx, MUZZLE + 0.6, 0, 1.1, '#fff1c4')
    }
    for (let i = 0; i < 6; i += 1) {
      this.disc(
        ctx,
        MUZZLE + Math.sqrt(elapsed) * (1.5 + i * 1.1),
        Math.sin(i * 2.4) * elapsed * 2.2,
        0.7 + elapsed * (1.4 + (i % 3) * 0.5),
        '#d8d2c6',
        (1 - elapsed) * 0.45,
      )
    }
  }

  private drawCat(ctx: CanvasRenderingContext2D) {
    const { remaining } = this.toys.cat
    const wag = Math.sin(remaining * 24) * remaining
    const oval = (x: number, y: number, rx: number, ry: number, angle: number, color: string) => {
      ctx.fillStyle = this.color(color)
      ctx.beginPath()
      ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2)
      ctx.fill()
    }
    this.disc(ctx, 0.5, 0.9, 5.4, '#000000', 0.3)
    const breath = 1 + Math.sin(remaining * 30) * 0.025 * remaining
    oval(0, 0, 5.3 * breath, 4.4 * breath, 0.15, '#a8683a')
    ctx.lineCap = 'round'
    ctx.strokeStyle = this.color('#74421f')
    ctx.lineWidth = 0.55
    for (const angle of [-2.5, -2.1, -1.7, -1.3]) {
      ctx.beginPath()
      ctx.moveTo(Math.cos(angle) * 2.5, Math.sin(angle) * 2)
      ctx.lineTo(Math.cos(angle) * 4.6, Math.sin(angle) * 3.8)
      ctx.stroke()
    }
    // Хвост обёрнут вокруг тела, кончик виляет, пока кота гладят.
    ctx.lineWidth = 1.5
    ctx.strokeStyle = this.color('#8d5229')
    ctx.beginPath()
    ctx.ellipse(0, 0.2, 5, 4.2, 0, Math.PI * 1.02, Math.PI * (0.45 + wag * 0.06), true)
    ctx.stroke()

    ctx.save()
    ctx.translate(3, 1)
    ctx.rotate(0.5 + wag * 0.1)
    ctx.fillStyle = this.color('#8d5229')
    for (const side of [-1, 1]) {
      ctx.beginPath()
      ctx.moveTo(side * 0.4, -1.6)
      ctx.lineTo(side * 1.7, -3)
      ctx.lineTo(side * 2, -0.9)
      ctx.fill()
    }
    oval(0, 0, 2.3, 2, 0, '#b97845')
    oval(0, 0.9, 1, 0.75, 0, '#e8d3b4')
    oval(0, 0.5, 0.28, 0.2, 0, '#7a3b34')
    ctx.strokeStyle = this.color('#2a1a10')
    ctx.lineWidth = 0.2
    for (const side of [-1, 1]) {
      ctx.beginPath()
      // Спит — веки опущены, гладят — довольно жмурится.
      if (remaining) ctx.arc(side * 0.95, 0.1, 0.45, Math.PI, Math.PI * 2)
      else ctx.arc(side * 0.95, -0.2, 0.45, 0, Math.PI)
      ctx.stroke()
    }
    ctx.restore()

    if (!remaining) return
    for (let i = 0; i < 3; i += 1) {
      const t = (1 - remaining) * 1.5 - i * 0.25
      if (t <= 0 || t >= 1) continue
      ctx.save()
      ctx.translate(2 + i * 1.5 + Math.sin(t * 6 + i) * 0.6, -1.5 - t * 6)
      ctx.fillStyle = this.color('#d8455a', 1 - t)
      ctx.beginPath()
      ctx.moveTo(0, 0.9)
      ctx.bezierCurveTo(-1.8, -0.4, -0.8, -1.5, 0, -0.5)
      ctx.bezierCurveTo(0.8, -1.5, 1.8, -0.4, 0, 0.9)
      ctx.fill()
      ctx.restore()
    }
  }

  private drawScrolls(ctx: CanvasRenderingContext2D) {
    const scroll = (y: number, width: number, angle: number) => {
      ctx.save()
      ctx.translate(0, y)
      ctx.rotate(angle)
      const body = { x: -width / 2, y: -1.5, w: width, h: 3 }
      this.shadowRect(ctx, body, 0.7, 0.6)
      this.fillRound(ctx, body, 0.6, '#cbbd96')
      this.fillRound(ctx, { ...body, y: -1, h: 0.8 }, 0.4, '#e3d8b8')
      this.fillRound(ctx, { x: -0.7, y: -1.6, w: 1.4, h: 3.2 }, 0.2, '#7c2f2b')
      ctx.restore()
    }
    scroll(-2.2, 30, 0.04)
    scroll(2.2, 25, -0.08)
  }

  private drawCup(ctx: CanvasRenderingContext2D) {
    this.disc(ctx, 0.7, 0.9, 5.2, '#000000', 0.3)
    this.disc(ctx, 0, 0, 5, '#cfc8b8')
    this.disc(ctx, 0, 0, 4.1, '#b9b1a0')
    ctx.strokeStyle = this.color('#ded8ca')
    ctx.lineWidth = 0.7
    ctx.beginPath()
    ctx.arc(3.3, 0, 1.3, -Math.PI / 2, Math.PI / 2)
    ctx.stroke()
    this.disc(ctx, 0, 0, 3.1, '#ded8ca')
    this.disc(ctx, 0, 0, 2.6, '#b9b1a0')
    const { face: level, remaining, played } = this.toys.cup
    // Стенки сужаются книзу: чем меньше кофе, тем уже его зеркало.
    this.disc(ctx, 0, 0, level ? 1.6 + level * 0.25 : 0.7, '#3b2417', level ? 1 : 0.5)
    if (played && level === 4) {
      for (let i = 0; i < 3; i += 1) {
        const rise = (1 - remaining) * (2 + i)
        this.disc(
          ctx,
          Math.sin(rise * 2 + i * 2),
          -rise,
          1 + rise * 0.5,
          '#ffffff',
          remaining * 0.28,
        )
      }
    }
  }

  private drawDie(ctx: CanvasRenderingContext2D, item: 'die1' | 'die2') {
    const { rotation, remaining: roll } = this.toys[item]
    const bounce = Math.abs(Math.sin(roll * Math.PI * 3)) * roll
    ctx.rotate(item === 'die1' ? 0.3 : -0.5)
    this.shadowRect(ctx, { x: -1.5, y: -1.5, w: 3, h: 3 }, 0.5 + bounce, 0.4)
    ctx.scale(1 + bounce * 0.22, 1 + bounce * 0.22)
    for (const { normal, right, down, pips } of visibleFaces(rotation)) {
      ctx.save()
      ctx.transform(right.x, right.z, down.x, down.z, normal.x * 1.5, normal.z * 1.5)
      const rect = { x: -1.5, y: -1.5, w: 3, h: 3 }
      this.fillRound(ctx, rect, 0.17, '#ede2c6')
      const shade = 0.06 + (1 - normal.y) * 0.36 + (normal.x + normal.z) * 0.07
      this.fillRound(ctx, rect, 0.17, '#492d18', shade)
      ctx.strokeStyle = this.color('#926e46', 0.55)
      ctx.lineWidth = 0.055
      ctx.stroke()
      for (const [px, py] of dieSpots(pips)) {
        this.disc(ctx, px * 0.8, py * 0.8, 0.28, '#2a1f18')
      }
      ctx.restore()
    }
  }

  /** Тёплый круг от лампы и затемнение к углам комнаты. */
  private drawLight(ctx: CanvasRenderingContext2D, tw: number, th: number) {
    const { x, y, w, h } = this.view
    const vignette = ctx.createRadialGradient(0, 0, tw * 0.7, 0, 0, tw + ROOM_MARGIN_X)
    vignette.addColorStop(0, this.color('#050302', 0))
    vignette.addColorStop(1, this.color('#050302', 0.62))
    ctx.fillStyle = vignette
    ctx.fillRect(x, y, w, h)

    if (!this.toys.lamp) return
    const lampX = -tw + TABLE_MARGIN_X / 2
    const lampY = -th + TABLE_MARGIN_Y / 2
    const glow = ctx.createRadialGradient(lampX, lampY, 0, lampX, lampY, 48)
    glow.addColorStop(0, this.color('#ffd596', 0.34))
    glow.addColorStop(0.35, this.color('#ffd596', 0.13))
    glow.addColorStop(1, this.color('#ffd596', 0))
    ctx.fillStyle = glow
    ctx.fillRect(x, y, w, h)
  }

  private drawSheet(ctx: CanvasRenderingContext2D, sheet: Rect) {
    const paper = {
      x: sheet.x - PAPER_MARGIN,
      y: sheet.y - PAPER_MARGIN,
      w: sheet.w + PAPER_MARGIN * 2,
      h: sheet.h + PAPER_MARGIN * 2,
    }
    this.shadowRect(ctx, paper, 0.8, 0.2)
    ctx.fillStyle = this.color('#d6c9a6')
    ctx.fillRect(paper.x, paper.y, paper.w, paper.h)
    ctx.strokeStyle = this.color('#5a4a34')
    ctx.lineWidth = 0.2
    ctx.strokeRect(sheet.x, sheet.y, sheet.w, sheet.h)
  }

  // ===== Примитивы =====

  /**
   * Тёмная тема — это CSS-инверсия всего canvas, под неё попал бы и стол.
   * Отдаём заранее инвертированный цвет, чтобы фильтр вернул исходный.
   */
  private color(hex: string, alpha = 1): string {
    const value = parseInt(hex.slice(1), 16)
    let rgb = { r: value >> 16, g: (value >> 8) & 255, b: value & 255 }
    if (this.dark) {
      rgb = invertForFilter({
        r: rgb.r * DARK_THEME_DIM,
        g: rgb.g * DARK_THEME_DIM,
        b: rgb.b * DARK_THEME_DIM,
      })
    }
    return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`
  }

  /** Рисует предмет в его собственных координатах, если он попадает в экран. */
  private at(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    angle: number,
    draw: () => void,
  ) {
    const { view } = this
    if (x + radius < view.x || x - radius > view.x + view.w) return
    if (y + radius < view.y || y - radius > view.y + view.h) return
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    draw()
    ctx.restore()
  }

  private fillRound(
    ctx: CanvasRenderingContext2D,
    r: Rect,
    radius: number,
    color: string,
    alpha = 1,
  ) {
    ctx.fillStyle = this.color(color, alpha)
    ctx.beginPath()
    ctx.roundRect(r.x, r.y, r.w, r.h, radius)
    ctx.fill()
  }

  private disc(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    color: string,
    alpha = 1,
  ) {
    ctx.fillStyle = this.color(color, alpha)
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
  }

  /** Мягкая тень стопкой прямоугольников: shadowBlur на весь экран слишком дорог. */
  private shadowRect(ctx: CanvasRenderingContext2D, r: Rect, depth: number, radius: number) {
    // У глубокой тени широкий край, на пяти ступенях видны полосы.
    const steps = depth > 2 ? 16 : 5
    for (let i = 0; i < steps; i += 1) {
      const grow = depth * ((i / (steps - 1)) * 1.2 - 0.4)
      this.fillRound(
        ctx,
        {
          x: r.x + depth * 0.6 - grow,
          y: r.y + depth * 0.8 - grow,
          w: r.w + grow * 2,
          h: r.h + grow * 2,
        },
        Math.max(0, radius + grow),
        '#000000',
        0.6 / steps,
      )
    }
  }

  private fillWood(ctx: CanvasRenderingContext2D, wood: Wood, tileUnits: number, area: Rect) {
    const tiles = this.getWoodTiles(wood)
    const wanted = tileUnits * this.pixelsPerUnit
    // Canvas не строит mip-уровни сам: мелкий масштаб рябил бы на большом тайле.
    const tile = [...tiles].reverse().find((t) => t.width >= wanted) ?? tiles[0]!
    const pattern = ctx.createPattern(tile, 'repeat')
    if (!pattern) return
    pattern.setTransform(new DOMMatrix().scale(tileUnits / tile.width))
    ctx.fillStyle = pattern
    ctx.fillRect(area.x, area.y, area.w, area.h)
  }

  private getWoodTiles(wood: Wood): HTMLCanvasElement[] {
    const key = `${wood.base}:${this.dark}`
    let tiles = this.tiles.get(key)
    if (!tiles) {
      const source = buildWoodTile(wood, TILE_SIZES[0]!, (hex, alpha) => this.color(hex, alpha))
      tiles = TILE_SIZES.map((size) => {
        if (size === source.width) return source
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = size
        const ctx = canvas.getContext('2d')!
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(source, 0, 0, size, size)
        return canvas
      })
      this.tiles.set(key, tiles)
    }
    return tiles
  }
}
