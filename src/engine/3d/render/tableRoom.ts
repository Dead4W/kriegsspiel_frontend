import { dieFaces } from '@/engine/world/dieRotation'
import { position, type Sample } from '@/engine/world/deskMotion'
import { dieSpots, type ToyFrame } from '@/engine/world/tableToys'
import { cannonRecoil, MUZZLE, shotFrames } from '@/engine/world/cannonShot'
import {
  blockColor,
  blocks,
  catPlace,
  isPresent,
  type Desk,
  type Movable,
  type Toy,
} from '@/engine/world/toyCatalog'
import * as THREE from 'three'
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
import type { SceneBounds } from './activeZone'

/**
 * Комната вокруг 3D карты: карта лежит на столе, как макет.
 *
 * Группа масштабируется из "единиц комнаты" в метры сцены, поэтому все размеры
 * ниже — в единицах. Ноль по высоте — столешница, Y вверх.
 */
export type TableRoom = {
  project(ray: THREE.Raycaster): Sample | null
  pick(ray: THREE.Raycaster): Toy | null
  update(params: {
    toys: ToyFrame
    enabled: boolean
    bounds: SceneBounds | null
    sheets: SceneBounds[]
    cellSize: number
    maxAnisotropy: number
    daylight: number
    skyColor: THREE.Color
  }): void
  dispose(): void
}

const FLOOR_Y = -46
const CEILING_Y = 150
const TABLE_THICKNESS = 3
// Насколько столешница ниже земли карты: толщина листа.
const SHEET_THICKNESS = 0.4
// Плоские накладки разносим по высоте, иначе они мерцают друг на друге.
const DECAL_STEP = 0.02

const ROOM_FOG_COLOR = 0x35281e

type Place = { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number }

export function createTableRoom(scene: THREE.Scene): TableRoom {
  const group = new THREE.Group()
  group.visible = false
  scene.add(group)

  let builder: RoomBuilder | null = null
  let builtKey = ''
  const roomFogColor = new THREE.Color(ROOM_FOG_COLOR)

  const clear = () => {
    group.clear()
    builder?.dispose()
    builder = null
  }

  return {
    project(ray) {
      if (!group.visible || !builder) return null
      const local = ray.ray.clone().applyMatrix4(group.matrixWorld.clone().invert())
      const point = local.intersectPlane(
        new THREE.Plane(new THREE.Vector3(0, 1, 0)),
        new THREE.Vector3(),
      )
      return point ? { ...builder.desk, x: point.x, y: point.z } : null
    },
    pick(ray) {
      if (!group.visible) return null
      const hit = ray
        .intersectObject(group)
        .find(({ object }) => object instanceof THREE.Mesh && !object.material.transparent)
      let obj = hit?.object
      while (obj && obj !== group) {
        if (obj.userData.toy) return obj.userData.toy
        obj = obj.parent ?? undefined
      }
      return null
    },
    update({ toys, enabled, bounds, sheets, cellSize, maxAnisotropy, daylight, skyColor }) {
      group.visible = enabled
      if (!enabled || !bounds) return

      const key = JSON.stringify([bounds, sheets, cellSize])
      if (key !== builtKey) {
        clear()
        const unit =
          Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / UNITS_PER_MAP_SIDE
        if (!(unit > 0)) return
        // Лист кладём чуть ниже земли, стол — ниже листа.
        const sheetTop = -Math.max(cellSize * 2, 2)
        const center = { x: (bounds.minX + bounds.maxX) / 2, z: (bounds.minZ + bounds.maxZ) / 2 }
        group.scale.setScalar(unit)
        group.position.set(center.x, sheetTop - SHEET_THICKNESS * unit, center.z)
        builder = new RoomBuilder(group, maxAnisotropy)
        builder.build(
          (bounds.maxX - bounds.minX) / unit / 2 + TABLE_MARGIN_X,
          (bounds.maxZ - bounds.minZ) / unit / 2 + TABLE_MARGIN_Y,
          sheets.map((sheet) => ({
            x: ((sheet.minX + sheet.maxX) / 2 - center.x) / unit,
            z: ((sheet.minZ + sheet.maxZ) / 2 - center.z) / unit,
            w: (sheet.maxX - sheet.minX) / unit,
            d: (sheet.maxZ - sheet.minZ) / unit,
          })),
        )
        builtKey = key
      }

      builder?.animate(toys)
      builder?.setDaylight(daylight, skyColor)
      scene.fog?.color.copy(roomFogColor).multiplyScalar(0.3 + daylight * 0.7)
    },
    dispose() {
      clear()
      scene.remove(group)
    },
  }
}

type ShotView = {
  group: THREE.Group
  ball: THREE.Mesh
  flash: THREE.Mesh
  smoke: THREE.Mesh[]
  haze: THREE.MeshBasicMaterial
}

class RoomBuilder {
  private readonly dice: THREE.Mesh[] = []
  private needle!: THREE.Group
  private shade!: THREE.MeshBasicMaterial
  private glow!: THREE.MeshBasicMaterial

  desk!: Desk
  /** Группы предметов, которые ездят по столу. */
  private readonly movable = new Map<Movable, THREE.Group>()
  private coin!: THREE.Group
  private coffee!: THREE.Mesh
  private readonly steam: THREE.Mesh[] = []
  private steamMaterial!: THREE.MeshBasicMaterial
  private barrel!: THREE.Group
  /** Выстрелы перекрываются, поэтому у каждого свои ядро и дым. */
  private readonly shots: ShotView[] = []
  private seal!: THREE.Group
  private cat?: { body: THREE.Mesh; head: THREE.Group; tail: THREE.Group; hearts: THREE.Mesh[] }

  animate(frame: ToyFrame) {
    const { lamp, needle } = frame
    for (const [item, group] of this.movable) {
      const { x, y } = position(frame, this.desk, item)
      group.position.set(x, 0, y)
    }
    for (const item of ['cannon', ...blocks] as const) {
      this.movable.get(item)!.rotation.y = (-frame[item].angle * Math.PI) / 180
    }
    this.animateCoin(frame)
    this.animateCup(frame)
    this.animateCannon(frame)
    this.animateCat(frame)
    this.seal.visible = frame.letter.face === 1
    this.seal.position.y = 0.3 + frame.letter.remaining * 5
    this.shade.color.setHex(lamp ? 0xf0cf8e : 0x53422d)
    this.glow.visible = lamp
    this.needle.rotation.y = -needle
    this.dice.forEach((mesh, i) => {
      const item = i ? 'die2' : 'die1'
      const { rotation, remaining: roll } = frame[item]
      mesh.quaternion.copy(rotation)
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(mesh.quaternion.clone().invert())
      mesh.position.y =
        1.5 * up.manhattanLength() + 4 * roll * Math.abs(Math.sin(roll * Math.PI * 3))
    })
  }

  private animateCoin({ coin }: ToyFrame) {
    const turn = coin.remaining ** 2 * Math.PI * 6
    this.coin.rotation.x = turn + (coin.face ? 0 : Math.PI)
    this.coin.position.y =
      0.22 + Math.sin(coin.remaining * Math.PI) * 6 + Math.abs(Math.sin(turn)) * 1.6
  }

  private animateCup({ cup }: ToyFrame) {
    if (!this.movable.has('cup')) return
    const level = cup.face
    this.coffee.position.y = 1.3 + level
    this.coffee.scale.set(0.55 + level * 0.11, 1, 0.55 + level * 0.11)
    const steaming = cup.played && level === 4
    this.steamMaterial.opacity = cup.remaining * 0.3
    this.steam.forEach((mesh, i) => {
      mesh.visible = steaming
      const rise = (1 - cup.remaining) * (4 + i * 2)
      mesh.position.set(Math.sin(rise + i * 2) * 0.8, 6 + rise, Math.cos(rise + i) * 0.5)
      mesh.scale.setScalar(0.8 + rise * 0.15)
    })
  }

  private animateCannon(frame: ToyFrame) {
    this.barrel.position.x = -cannonRecoil(frame)
    const shots = shotFrames(frame, this.desk)
    while (this.shots.length < shots.length) this.shots.push(this.buildShot())
    this.shots.forEach(({ group, ball, flash, smoke, haze }, index) => {
      const shot = shots[index]
      group.visible = Boolean(shot)
      if (!shot) return
      const elapsed = shot.smoke
      group.position.set(shot.x, 0, shot.y)
      group.rotation.y = (-shot.angle * Math.PI) / 180
      ball.visible = shot.ball !== null
      ball.position.x = shot.ball ?? 0
      flash.visible = elapsed < 0.1
      haze.opacity = (1 - elapsed) * 0.5
      smoke.forEach((mesh, i) => {
        mesh.visible = elapsed < 1
        mesh.position.set(
          MUZZLE + Math.sqrt(elapsed) * (1.5 + i * 1.1),
          2.3 + elapsed * (1 + (i % 3) * 1.4),
          Math.sin(i * 2.4) * elapsed * 2.2,
        )
        mesh.scale.setScalar(0.7 + elapsed * (1.4 + (i % 3) * 0.5))
      })
    })
  }

  private animateCat({ cat: { remaining } }: ToyFrame) {
    if (!this.cat) return
    const { body, head, tail, hearts } = this.cat
    const wag = Math.sin(remaining * 24) * remaining
    body.scale.y = 3 * (1 + Math.sin(remaining * 30) * 0.03 * remaining)
    head.rotation.x = wag * 0.12
    head.position.y = 2.8 + Math.sin(Math.min(1, remaining * 2) * (Math.PI / 2)) * 0.8
    tail.rotation.y = wag * 0.25
    hearts.forEach((mesh, i) => {
      const t = (1 - remaining) * 1.5 - i * 0.25
      mesh.visible = remaining > 0 && t > 0 && t < 1
      mesh.position.set(2 + i * 1.3, 6 + t * 7, Math.sin(t * 6 + i))
      mesh.rotation.y = t * 5 + i
      mesh.scale.setScalar(Math.sin(Math.min(1, Math.max(0, t)) * Math.PI))
    })
  }

  private readonly box = new THREE.BoxGeometry(1, 1, 1)
  private readonly plane = new THREE.PlaneGeometry(1, 1)
  private readonly sphere = new THREE.SphereGeometry(1, 20, 14)
  private readonly geometries: THREE.BufferGeometry[] = [this.box, this.plane, this.sphere]
  private readonly textures: THREE.Texture[] = []
  private readonly materials: THREE.Material[] = []
  private readonly litMaterials: THREE.MeshStandardMaterial[] = []
  private readonly byColor = new Map<string, THREE.MeshStandardMaterial>()
  private readonly shadowMaterial: THREE.MeshBasicMaterial
  private readonly roundShadowMaterial: THREE.MeshBasicMaterial
  private readonly windowMaterial = new THREE.MeshBasicMaterial({ fog: false })

  constructor(
    private readonly root: THREE.Group,
    private readonly maxAnisotropy: number,
  ) {
    this.materials.push(this.windowMaterial)
    const shadowMaterial = (round: boolean) =>
      new THREE.MeshBasicMaterial({
        map: this.texture(createShadowCanvas(round)),
        transparent: true,
        depthWrite: false,
        fog: false,
      })
    this.shadowMaterial = shadowMaterial(false)
    this.roundShadowMaterial = shadowMaterial(true)
    this.materials.push(this.shadowMaterial, this.roundShadowMaterial)
  }

  build(tw: number, th: number, sheets: Array<{ x: number; z: number; w: number; d: number }>) {
    this.desk = { tw, th }
    this.buildRoom(tw + ROOM_MARGIN_X, th + ROOM_MARGIN_Y)
    this.buildRug(tw + 32, th + 28)
    this.buildTable(tw, th)
    this.buildChairs(tw, th)
    this.buildTableItems(tw, th)

    for (const sheet of sheets) {
      const w = sheet.w + PAPER_MARGIN * 2
      const d = sheet.d + PAPER_MARGIN * 2
      this.shadow(this.root, sheet.x + 0.4, 0, sheet.z + 0.5, w + 2, d + 2)
      this.addBox(this.root, w, SHEET_THICKNESS, d, '#d6c9a6', {
        x: sheet.x,
        y: SHEET_THICKNESS / 2,
        z: sheet.z,
      })
    }
  }

  /** Комнату освещает то же солнце, но совсем гаснуть ночью она не должна. */
  setDaylight(daylight: number, skyColor: THREE.Color) {
    const intensity = THREE.MathUtils.lerp(0.16, 0.42, daylight)
    for (const material of this.litMaterials) material.emissiveIntensity = intensity
    this.windowMaterial.color.copy(skyColor)
  }

  dispose() {
    for (const item of [...this.geometries, ...this.materials, ...this.textures]) item.dispose()
  }

  // ===== Комната =====

  private buildRoom(rw: number, rh: number) {
    const height = CEILING_Y - FLOOR_Y
    const middle = (CEILING_Y + FLOOR_Y) / 2

    this.addPlane(this.root, rw * 2, rh * 2, this.wood(FLOOR_WOOD, rw * 2, rh * 2, 64), {
      y: FLOOR_Y,
      rx: -Math.PI / 2,
    })
    this.addPlane(this.root, rw * 2, rh * 2, this.colored('#4a443a'), {
      y: CEILING_Y,
      rx: Math.PI / 2,
    })

    // Стена смотрит внутрь комнаты: снаружи её не видно, обзор сверху не закрыт.
    const walls = [
      { width: rw * 2, x: 0, z: -rh, ry: 0 },
      { width: rw * 2, x: 0, z: rh, ry: Math.PI },
      { width: rh * 2, x: -rw, z: 0, ry: Math.PI / 2 },
      { width: rh * 2, x: rw, z: 0, ry: -Math.PI / 2 },
    ]
    walls.forEach(({ width, x, z, ry }, index) => {
      const wall = this.group(this.root, { x, z, ry })
      this.addPlane(wall, width, height, this.colored('#46503f'), { y: middle })
      this.addPlane(wall, width, 48, this.colored('#4a2e1a'), { y: FLOOR_Y + 24, z: 0.3 })
      this.addPlane(wall, width, 2, this.colored('#7d5533'), { y: FLOOR_Y + 48, z: 0.5 })
      this.addPlane(wall, width, 4, this.colored('#2b1a0e'), { y: FLOOR_Y + 2, z: 0.5 })
      this.addPlane(wall, width, 4, this.colored('#7d5533'), { y: CEILING_Y - 2, z: 0.5 })

      if (index === 0) {
        for (const side of [-1, 1]) this.buildBookshelf(wall, side * width * 0.27, side + 5)
        this.buildPicture(wall)
      } else if (index === 1) {
        this.buildPicture(wall)
      } else {
        for (const side of [-1, 1]) this.buildWindow(wall, side * width * 0.24)
      }
    })

    for (const x of [-1, 1]) this.buildPlant(x * (rw - 16), rh - 16)
  }

  private buildWindow(wall: THREE.Group, x: number) {
    const frame = this.group(wall, { x, y: 62, z: 0.6 })
    this.addBox(frame, 48, 88, 2, '#5f3c22')
    this.addPlane(frame, 41, 81, this.windowMaterial, { z: 1.2 })
    this.addBox(frame, 1.6, 82, 1.2, '#5f3c22', { z: 1.6 })
    for (const y of [-14, 14]) this.addBox(frame, 42, 1.6, 1.2, '#5f3c22', { y, z: 1.6 })
    this.addBox(frame, 54, 2.5, 6, '#7d5533', { y: -45, z: 3 })
    for (const side of [-1, 1]) {
      this.addBox(frame, 11, 98, 3, '#5d2c27', { x: side * 26, y: -1, z: 3 })
    }
    this.addCylinder(frame, 0.9, 0.9, 74, '#a98444', { y: 49, z: 4, rz: Math.PI / 2 })
  }

  private buildPicture(wall: THREE.Group) {
    const picture = this.group(wall, { y: 62, z: 0.6 })
    this.addBox(picture, 52, 36, 2, '#8d6b34')
    this.addPlane(picture, 46, 30, this.colored('#8fa0a3'), { z: 1.2 })
    this.addPlane(picture, 46, 13, this.colored('#55643f'), { y: -8.5, z: 1.4 })
    this.addPlane(picture, 46, 5, this.colored('#3a482f'), { y: -12.5, z: 1.6 })
  }

  private buildBookshelf(wall: THREE.Group, x: number, seed: number) {
    const random = createRandom(seed * 977)
    const width = 62
    const height = 110
    const depth = 14
    const shelf = this.group(wall, { x, y: FLOOR_Y, z: depth / 2 + 0.6 })
    this.shadow(shelf, 0, 0, 4, width + 14, depth + 14)
    this.addBox(shelf, width, height, 1, '#23160c', { y: height / 2, z: -depth / 2 + 0.5 })
    for (const side of [-1, 1]) {
      this.addBox(shelf, 2, height, depth, '#4a2e1a', {
        x: (side * (width - 2)) / 2,
        y: height / 2,
      })
    }

    const rows = 5
    const rowHeight = (height - 2) / rows
    const books: Array<{ matrix: THREE.Matrix4; color: string }> = []
    for (let row = 0; row <= rows; row += 1) {
      const y = 1 + row * rowHeight
      this.addBox(shelf, width, 2, depth, '#4a2e1a', { y })
      if (row === rows) break
      for (let bx = -width / 2 + 2.4; bx < width / 2 - 6; ) {
        const thickness = 2 + random() * 2.4
        const bookHeight = rowHeight * (0.58 + random() * 0.28)
        books.push({
          matrix: new THREE.Matrix4()
            .makeTranslation(bx + thickness / 2, y + 1 + bookHeight / 2, -1)
            .scale(new THREE.Vector3(thickness, bookHeight, 9 + random() * 2)),
          color: BOOK_COLORS[Math.floor(random() * BOOK_COLORS.length)]!,
        })
        bx += thickness + 0.15 + (random() > 0.92 ? 4 : 0)
      }
    }

    // Сотни книг — по одному вызову отрисовки на цвет обложки.
    for (const color of BOOK_COLORS) {
      const sameColor = books.filter((book) => book.color === color)
      if (!sameColor.length) continue
      const mesh = new THREE.InstancedMesh(this.box, this.colored(color), sameColor.length)
      sameColor.forEach((book, i) => mesh.setMatrixAt(i, book.matrix))
      shelf.add(mesh)
    }
  }

  private buildPlant(x: number, z: number) {
    const plant = this.group(this.root, { x, y: FLOOR_Y, z })
    this.roundShadow(plant, 1, 1, 26)
    this.addCylinder(plant, 8, 6, 14, '#8a5236', { y: 7 })
    this.addCylinder(plant, 7.2, 7.2, 0.4, '#2a1c12', { y: 14.1 })
    const leaf = this.geometry(new THREE.SphereGeometry(1, 10, 6))
    for (let i = 0; i < 14; i += 1) {
      const branch = this.group(plant, { y: 14, ry: (i * Math.PI * 2 * 5) / 14 })
      const lift = this.group(branch, { rz: 0.5 + (i % 4) * 0.24 })
      const mesh = new THREE.Mesh(leaf, this.colored(i % 2 ? '#3f6138' : '#527544'))
      mesh.scale.set(12 + (i % 3) * 2, 0.5, 2.6)
      mesh.position.x = 12
      lift.add(mesh)
    }
  }

  private buildRug(hw: number, hh: number) {
    const canvas = document.createElement('canvas')
    const scale = 2048 / (Math.max(hw, hh) * 2)
    canvas.width = Math.round(hw * 2 * scale)
    canvas.height = Math.round(hh * 2 * scale)
    const ctx = canvas.getContext('2d')!
    ctx.scale(scale, scale)
    const bands: Array<[number, string]> = [
      [0, '#4f2723'],
      [2.5, '#9a7c4c'],
      [3.3, '#2d3540'],
      [8, '#9a7c4c'],
      [8.8, '#5d2c27'],
    ]
    for (const [inset, color] of bands) {
      ctx.fillStyle = color
      ctx.fillRect(inset, inset, (hw - inset) * 2, (hh - inset) * 2)
    }
    this.addPlane(this.root, hw * 2, hh * 2, this.textured(canvas), {
      y: FLOOR_Y + DECAL_STEP * 2,
      rx: -Math.PI / 2,
    })
  }

  // ===== Стол =====

  private buildTable(tw: number, th: number) {
    this.shadow(this.root, 4, FLOOR_Y + DECAL_STEP * 3, 5, tw * 2 + 34, th * 2 + 34)
    // Запекаем отделку в столешницу, не добавляя прозрачных слоёв под картой.
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(tw * 28)
    canvas.height = Math.round(th * 28)
    const ctx = canvas.getContext('2d')!
    const tile = buildWoodTile(TABLE_WOOD, 700, hexToRgba)
    ctx.fillStyle = ctx.createPattern(tile, 'repeat')!
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.scale(canvas.width / (2 * tw), canvas.height / (2 * th))
    drawCommandDesk(ctx, tw, th, hexToRgba)
    this.addPlane(this.root, tw * 2, th * 2, this.textured(canvas), {
      rx: -Math.PI / 2,
    })
    this.addBox(this.root, tw * 2, TABLE_THICKNESS, th * 2, '#5a3820', {
      y: -TABLE_THICKNESS / 2 - DECAL_STEP,
    })
    // Кант чуть выступает за столешницу
    for (const side of [-1, 1]) {
      this.addBox(this.root, tw * 2 + 2, TABLE_THICKNESS, 1, '#84572f', {
        y: -TABLE_THICKNESS / 2 + 0.1,
        z: side * (th + 0.5),
      })
      this.addBox(this.root, 1, TABLE_THICKNESS, th * 2, '#84572f', {
        x: side * (tw + 0.5),
        y: -TABLE_THICKNESS / 2 + 0.1,
      })
      this.addBox(this.root, tw * 2 - 12, 6, 1.5, '#4a2e1a', { y: -6, z: side * (th - 6) })
      this.addBox(this.root, 1.5, 6, th * 2 - 12, '#4a2e1a', { x: side * (tw - 6), y: -6 })
    }
    const legHeight = -FLOOR_Y - TABLE_THICKNESS
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        this.addBox(this.root, 6, legHeight, 6, '#4a2e1a', {
          x: x * (tw - 6),
          y: FLOOR_Y + legHeight / 2,
          z: z * (th - 6),
        })
      }
    }
  }

  private buildChairs(tw: number, th: number) {
    const row = (half: number, place: (offset: number) => [number, number, number]) => {
      const count = Math.max(1, Math.round(half / 28))
      for (let i = 0; i < count; i += 1) {
        const [x, z, ry] = place(-half + (half * 2 * (i + 0.5)) / count)
        this.buildChair(x, z, ry)
      }
    }
    row(tw, (x) => [x, -th - 7, 0])
    row(tw, (x) => [x, th + 7, Math.PI])
    row(th, (z) => [-tw - 7, z, Math.PI / 2])
    row(th, (z) => [tw + 7, z, -Math.PI / 2])
  }

  private buildChair(x: number, z: number, ry: number) {
    const chair = this.group(this.root, { x, y: FLOOR_Y, z, ry })
    this.shadow(chair, 0, DECAL_STEP * 4, 0, 26, 26)
    this.addBox(chair, 18, 2, 18, '#4a2e1a', { y: 24 })
    this.addBox(chair, 15.5, 2, 15.5, '#35503f', { y: 25.5 })
    for (const side of [-1, 1]) {
      this.addBox(chair, 2, 24, 2, '#4a2e1a', { x: side * 8, y: 12, z: 8 })
      this.addBox(chair, 2, 58, 2, '#4a2e1a', { x: side * 8, y: 29, z: -8 })
    }
    this.addBox(chair, 14, 18, 1.4, '#35503f', { y: 44, z: -8 })
    this.addBox(chair, 18, 4, 2.4, '#5f3c22', { y: 56, z: -8 })
  }

  private buildTableItems(tw: number, th: number) {
    const x = tw - TABLE_MARGIN_X / 2
    const z = th - TABLE_MARGIN_Y / 2

    this.buildLamp(-x, -z)
    this.buildBooks(x, -z + 1)
    this.buildCompass()
    this.buildLetter(-x, z - 2)
    this.buildRuler(-tw * 0.25, z + 1)
    this.buildTroopBlocks()
    this.buildScrolls(tw * 0.2, -z)
    if (isPresent(this.desk, 'cup')) this.buildCup()
    if (isPresent(this.desk, 'cat')) this.buildCat()
    this.buildCoin()
    this.buildCannon()
    this.buildDice()
  }

  private buildLamp(x: number, z: number) {
    const lamp = this.group(this.root, { x, z })
    lamp.userData.toy = 'lamp'
    this.roundShadow(lamp, 0.8, 1, 16)
    this.addCylinder(lamp, 4.6, 5.2, 1.4, '#a98444', { y: 0.7 })
    this.addCylinder(lamp, 0.8, 1.4, 15, '#a98444', { y: 8 })

    const shade = new THREE.MeshBasicMaterial({
      color: 0xf0cf8e,
      side: THREE.DoubleSide,
      fog: false,
    })
    this.shade = shade
    this.materials.push(shade)
    const geometry = this.geometry(new THREE.CylinderGeometry(3.6, 7.4, 8, 36, 1, true))
    const mesh = new THREE.Mesh(geometry, shade)
    mesh.position.y = 18
    lamp.add(mesh)

    // Пятно света на столе вместо настоящего источника: тот удорожил бы всю карту.
    const glow = new THREE.MeshBasicMaterial({
      map: this.texture(createGlowCanvas()),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    })
    this.glow = glow
    this.materials.push(glow)
    // Пятно шире полей стола, поэтому вырезаем из него часть, лежащую на столе.
    const size = 46
    const left = TABLE_MARGIN_X / 2
    const back = TABLE_MARGIN_Y / 2
    const w = size / 2 + left
    const d = size / 2 + back
    const glowGeometry = this.geometry(new THREE.PlaneGeometry(w, d))
    const uv = glowGeometry.getAttribute('uv')
    for (let i = 0; i < uv.count; i += 1) {
      uv.setXY(i, 1 - ((1 - uv.getX(i)) * w) / size, (uv.getY(i) * d) / size)
    }
    const spot = new THREE.Mesh(glowGeometry, glow)
    this.place(spot, {
      x: (size / 2 - left) / 2,
      y: DECAL_STEP * 2,
      z: (size / 2 - back) / 2,
      rx: -Math.PI / 2,
    })
    spot.renderOrder = 2
    lamp.add(spot)
  }

  private buildBooks(x: number, z: number) {
    const stack = this.group(this.root, { x, z, ry: -0.18 })
    this.shadow(stack, 0.6, 0, 0.8, 21, 17)
    const books: Array<[number, number, number, number, string]> = [
      [15, 2.6, 11, 0, '#2c3c58'],
      [13, 2.2, 9.5, 0.28, '#6e2b28'],
      [10, 1.8, 7.5, -0.12, '#2f4a3a'],
    ]
    let y = 0
    for (const [w, h, d, ry, color] of books) {
      const book = this.group(stack, { y, ry })
      this.addBox(book, w, 0.3, d, color, { y: 0.15 })
      this.addBox(book, w - 0.6, h - 0.6, d - 0.8, '#cfc3a2', { y: h / 2 })
      this.addBox(book, w, 0.3, d, color, { y: h - 0.15 })
      this.addBox(book, 0.4, h, d, color, { x: -w / 2 + 0.1, y: h / 2 })
      y += h
    }
  }

  private buildCompass() {
    const compass = this.movableGroup('compass', -0.4)
    this.needle = this.group(compass, {})
    this.roundShadow(compass, 0.5, 0.6, 15)
    this.addCylinder(compass, 5.8, 5.8, 1.6, '#a98444', { y: 0.8 })
    this.addCylinder(compass, 4.9, 4.9, 0.1, '#e2d8bc', { y: 1.65 })
    for (let i = 0; i < 16; i += 1) {
      const angle = (i * Math.PI) / 8
      this.addBox(compass, i % 4 ? 0.5 : 1, 0.06, 0.16, '#3a2f22', {
        x: Math.cos(angle) * 4.2,
        y: 1.74,
        z: Math.sin(angle) * 4.2,
        ry: -angle,
      })
    }
    this.addBox(this.needle, 0.8, 0.15, 3.5, '#8f3a34', { y: 1.95, z: -1.75 })
    this.addBox(this.needle, 0.8, 0.15, 3.5, '#33415a', { y: 1.95, z: 1.75 })
    this.addCylinder(compass, 0.5, 0.5, 0.5, '#8d6b34', { y: 2 })
  }

  private buildLetter(x: number, z: number) {
    const letter = this.group(this.root, { x, z, ry: 0.14 })
    letter.userData.toy = 'letter'
    this.seal = this.group(letter, { x: 2.4, z: 6 })
    this.addCylinder(this.seal, 1.4, 1.5, 0.25, '#a8301f', {})
    this.addCylinder(this.seal, 0.9, 0.9, 0.1, '#852119', { y: 0.14 })
    this.shadow(letter, -0.8, 0, 1.7, 14, 16)
    this.addBox(letter, 11, 0.12, 13, '#d8ccab', { x: -1, y: 0.12, z: 1.5 })
    for (let i = 0; i < 8; i += 1) {
      const width = i === 7 ? 3.8 : 8 + (i % 3) * 0.3
      this.addBox(letter, width, 0.04, 0.18, '#4a3f30', {
        x: -5.3 + width / 2,
        y: 0.2,
        z: -3 + i * 1.2,
      })
    }
    this.roundShadow(letter, 7.2, -3.8, 6)
    this.addCylinder(letter, 1.5, 2.1, 2.4, '#39424c', { x: 7, y: 1.2, z: -4 })
    this.addCylinder(letter, 1, 1, 0.1, '#11151c', { x: 7, y: 2.42, z: -4 })
    const quill = this.group(letter, { x: 7, y: 2, z: -4, ry: 0.6, rz: -0.35 })
    this.addCylinder(quill, 0.12, 0.08, 12, '#6b5c48', { y: 6 })
    this.addBox(quill, 1.9, 8, 0.1, '#e6e0d2', { y: 8.4 })
  }

  private buildRuler(x: number, z: number) {
    const ruler = this.group(this.root, { x, z, ry: -0.05 })
    this.shadow(ruler, 0.2, 0, 0.3, 36, 4.4)
    this.addBox(ruler, 34, 0.4, 3, '#b99258', { y: 0.2 })
    for (let i = 0; i <= 32; i += 1) {
      const length = i % 4 ? 0.6 : 1.3
      this.addBox(ruler, 0.14, 0.04, length, '#3a2a18', {
        x: -16 + i,
        y: 0.42,
        z: -1.5 + length / 2,
      })
    }
  }

  private buildTroopBlocks() {
    for (const item of blocks) {
      const color = blockColor(item)
      const block = this.movableGroup(item)
      this.shadow(block, 0.2, 0, 0.3, 5.4, 3.4)
      this.addBox(block, 4, 1.2, 2, color, { y: 0.6 })
      this.addBox(block, 3.2, 0.06, 1.2, '#e6dfcf', { y: 1.22 })
      this.addBox(block, 2.8, 0.06, 0.8, color, { y: 1.27 })
    }
  }

  private buildScrolls(x: number, z: number) {
    for (const [dz, length, ry] of [
      [-2.2, 30, -0.04],
      [2.2, 25, 0.08],
    ] as const) {
      const scroll = this.group(this.root, { x, z: z + dz, ry })
      this.shadow(scroll, 0.3, 0, 0.5, length + 2, 5)
      this.addCylinder(scroll, 1.5, 1.5, length, '#cbbd96', { y: 1.5, rz: Math.PI / 2 })
      this.addCylinder(scroll, 0.9, 0.9, length + 0.1, '#8d8162', { y: 1.5, rz: Math.PI / 2 })
      this.addCylinder(scroll, 1.58, 1.58, 1.4, '#7c2f2b', { y: 1.5, rz: Math.PI / 2 })
    }
  }

  private buildCup() {
    const cup = this.movableGroup('cup')
    this.roundShadow(cup, 0.5, 0.7, 14)
    this.addCylinder(cup, 5, 3.4, 0.7, '#cfc8b8', { y: 0.4 })
    // Чашка без крышки: видно, сколько кофе осталось.
    const wall = this.lit({ color: '#ded8ca', emissive: '#ded8ca', side: THREE.DoubleSide })
    const walls = this.geometry(new THREE.CylinderGeometry(3.1, 2.1, 4.6, 36, 1, true))
    const body = new THREE.Mesh(walls, wall)
    body.position.y = 3
    cup.add(body)
    this.addCylinder(cup, 2.15, 2.1, 0.2, '#cfc8b8', { y: 0.9 })
    this.coffee = this.addCylinder(cup, 2.9, 2.9, 0.1, '#3b2417', {})
    this.steamMaterial = this.haze('#ffffff')
    for (let i = 0; i < 3; i += 1) this.steam.push(this.effect(cup, this.steamMaterial))
    const handle = new THREE.Mesh(
      this.geometry(new THREE.TorusGeometry(1.3, 0.32, 10, 24)),
      this.colored('#ded8ca'),
    )
    handle.position.set(3.3, 3.2, 0)
    cup.add(handle)
  }

  private buildDice() {
    for (const [item, ry] of [
      ['die1', -0.3],
      ['die2', 0.5],
    ] as const) {
      const die = this.movableGroup(item, ry)
      this.shadow(die, 0.3, 0, 0.4, 4.8, 4.8)
      const mesh = new THREE.Mesh(
        this.box,
        // Порядок граней BoxGeometry: +x, -x, +y, -y, +z, -z
        dieFaces.map((pips) => this.textured(createDieFaceCanvas(pips))),
      )
      mesh.scale.setScalar(3)
      mesh.position.y = 1.5
      mesh.userData.toy = item
      this.dice.push(mesh)
      die.add(mesh)
    }
  }

  private buildCoin() {
    const holder = this.movableGroup('coin')
    this.roundShadow(holder, 0.2, 0.2, 4.2)
    const coin = this.group(holder, {})
    this.coin = coin
    this.addCylinder(coin, 1.6, 1.6, 0.3, '#c39a44', {})
    for (const side of [-1, 1]) {
      this.addCylinder(coin, 1.35, 1.35, 0.02, '#d9b45c', { y: side * 0.16 })
    }
    // Орёл — звезда, решка — крестик, как в 2D.
    const points = Array.from({ length: 10 }, (_, i) => {
      const angle = (i * Math.PI) / 5 + Math.PI / 2
      return new THREE.Vector2(Math.cos(angle), Math.sin(angle)).multiplyScalar(i % 2 ? 0.38 : 0.95)
    })
    const star = new THREE.Mesh(
      this.geometry(new THREE.ShapeGeometry(new THREE.Shape(points))),
      this.colored('#6b4d1e'),
    )
    this.place(star, { y: 0.19, rx: -Math.PI / 2 })
    coin.add(star)
    for (const side of [-1, 1]) {
      this.addBox(coin, 0.32, 0.05, 1.7, '#6b4d1e', { y: -0.17, ry: (side * Math.PI) / 4 })
    }
  }

  private buildCannon() {
    const cannon = this.movableGroup('cannon')
    this.shadow(cannon, -0.3, 0, 0, 10, 6.4)
    const gun = this.group(cannon, {})
    this.barrel = gun
    this.addBox(gun, 4.8, 0.5, 0.9, '#5f3c22', { x: -2, y: 1.1, rz: 0.32 })
    this.addCylinder(gun, 0.2, 0.2, 4, '#3a2f22', { y: 1.6, rx: Math.PI / 2 })
    for (const side of [-1, 1]) {
      this.addCylinder(gun, 1.6, 1.6, 0.45, '#4a2e1a', { y: 1.6, z: side * 1.8, rx: Math.PI / 2 })
      this.addCylinder(gun, 0.4, 0.4, 0.6, '#a98444', { y: 1.6, z: side * 1.8, rx: Math.PI / 2 })
    }
    const along = -Math.PI / 2
    this.addCylinder(gun, 0.65, 1, 5.4, '#a98444', { x: 0.9, y: 2.4, rz: along })
    this.addCylinder(gun, 0.85, 0.85, 0.6, '#8d6b34', { x: 3.5, y: 2.4, rz: along })
    this.addCylinder(gun, 0.45, 0.45, 0.02, '#15110d', { x: 3.82, y: 2.4, rz: along })
    this.addCylinder(gun, 0.4, 0.4, 0.7, '#8d6b34', { x: -2.1, y: 2.4, rz: along })
  }

  private buildShot(): ShotView {
    const group = this.group(this.root, {})
    const ball = this.effect(group, this.colored('#23262b'))
    ball.scale.setScalar(0.65)
    ball.position.y = 1.2
    const glow = this.haze('#ffc46a')
    glow.opacity = 0.9
    const flash = this.effect(group, glow)
    flash.scale.setScalar(1.6)
    flash.position.set(MUZZLE + 1, 2.4, 0)
    const haze = this.haze('#d8d2c6')
    const smoke = Array.from({ length: 6 }, () => this.effect(group, haze))
    return { group, ball, flash, smoke, haze }
  }

  private buildCat() {
    const place = catPlace(this.desk)
    const cat = this.group(this.root, { x: place.x, z: place.y })
    cat.userData.toy = 'cat'
    this.roundShadow(cat, 0.5, 0.6, 14)
    const body = this.ellipsoid(cat, '#a8683a', [5.2, 3, 4.3], { y: 1.8 })
    for (const x of [-2.6, -1.1, 0.4]) {
      // Полоски — чуть выступающие кольца поперёк спины.
      const k = Math.sqrt(1 - (x / 5.2) ** 2)
      this.ellipsoid(cat, '#74421f', [0.35, 3.06 * k, 4.36 * k], { x, y: 1.85 })
    }

    const head = this.group(cat, { x: 3.4, y: 2.8, z: 1.8, ry: -0.6 })
    this.ellipsoid(head, '#b97845', [2, 1.8, 2.1], {})
    this.ellipsoid(head, '#e8d3b4', [0.7, 0.6, 0.9], { x: 1.6, y: -0.4 })
    this.ellipsoid(head, '#7a3b34', [0.2, 0.18, 0.25], { x: 2.25, y: -0.15 })
    for (const side of [-1, 1]) {
      this.addCylinder(head, 0, 0.75, 1.5, '#8d5229', { y: 1.9, z: side * 1.15, rx: side * 0.25 })
      this.addBox(head, 0.1, 0.12, 0.7, '#2a1a10', {
        x: 1.82,
        y: 0.3,
        z: side * 0.8,
        ry: -side * 0.4,
      })
    }

    const tail = this.group(cat, {})
    const ring = new THREE.Mesh(
      this.geometry(new THREE.TorusGeometry(4.8, 0.7, 10, 32, Math.PI * 0.75)),
      this.colored('#8d5229'),
    )
    ring.position.y = 0.7
    ring.rotation.set(Math.PI / 2, 0, Math.PI * 0.3)
    tail.add(ring)

    const shape = new THREE.Shape()
    shape.moveTo(0, -0.9)
    shape.bezierCurveTo(-1.8, 0.4, -0.8, 1.5, 0, 0.5)
    shape.bezierCurveTo(0.8, 1.5, 1.8, 0.4, 0, -0.9)
    const heart = this.geometry(new THREE.ShapeGeometry(shape))
    const red = new THREE.MeshBasicMaterial({
      color: '#d8455a',
      side: THREE.DoubleSide,
      fog: false,
    })
    this.materials.push(red)
    const hearts = [0, 1, 2].map(() => this.effect(cat, red, heart))
    this.cat = { body, head, tail, hearts }
  }

  // ===== Примитивы =====

  private movableGroup(item: Movable, ry = 0) {
    const group = this.group(this.root, { ry })
    group.userData.toy = item
    this.movable.set(item, group)
    return group
  }

  private ellipsoid(
    parent: THREE.Object3D,
    color: string,
    [x, y, z]: [number, number, number],
    place: Place,
  ) {
    const mesh = new THREE.Mesh(this.sphere, this.colored(color))
    mesh.scale.set(x, y, z)
    this.place(mesh, place)
    parent.add(mesh)
    return mesh
  }

  /** Дым, пар и прочее временное: появляется по ходу анимации и не ловит нажатия. */
  private effect(
    parent: THREE.Object3D,
    material: THREE.Material,
    geometry: THREE.BufferGeometry = this.sphere,
  ) {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.visible = false
    mesh.raycast = () => {}
    parent.add(mesh)
    return mesh
  }

  private haze(color: string) {
    const material = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      depthWrite: false,
      fog: false,
    })
    this.materials.push(material)
    return material
  }

  private place(object: THREE.Object3D, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 }: Place) {
    object.position.set(x, y, z)
    object.rotation.set(rx, ry, rz)
  }

  private group(parent: THREE.Object3D, place: Place) {
    const group = new THREE.Group()
    this.place(group, place)
    parent.add(group)
    return group
  }

  private addBox(
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    color: string,
    place: Place = {},
  ) {
    const mesh = new THREE.Mesh(this.box, this.colored(color))
    mesh.scale.set(w, h, d)
    this.place(mesh, place)
    parent.add(mesh)
    return mesh
  }

  private addPlane(
    parent: THREE.Object3D,
    w: number,
    h: number,
    material: THREE.Material,
    place: Place,
  ) {
    const mesh = new THREE.Mesh(this.plane, material)
    mesh.scale.set(w, h, 1)
    this.place(mesh, place)
    parent.add(mesh)
    return mesh
  }

  private addCylinder(
    parent: THREE.Object3D,
    top: number,
    bottom: number,
    height: number,
    color: string,
    place: Place,
  ) {
    const geometry = this.geometry(new THREE.CylinderGeometry(top, bottom, height, 36))
    const mesh = new THREE.Mesh(geometry, this.colored(color))
    this.place(mesh, place)
    parent.add(mesh)
    return mesh
  }

  /** Мягкая контактная тень: карта теней солнца на всю комнату не растянется. */
  private shadow(
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    material = this.shadowMaterial,
  ) {
    const mesh = this.addPlane(parent, w, d, material, {
      x,
      y: y + DECAL_STEP,
      z,
      rx: -Math.PI / 2,
    })
    mesh.renderOrder = 1
  }

  private roundShadow(parent: THREE.Object3D, x: number, z: number, diameter: number) {
    this.shadow(parent, x, 0, z, diameter, diameter, this.roundShadowMaterial)
  }

  private geometry<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometries.push(geometry)
    return geometry
  }

  private texture(canvas: HTMLCanvasElement) {
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = Math.min(16, this.maxAnisotropy)
    this.textures.push(texture)
    return texture
  }

  private lit(params: THREE.MeshStandardMaterialParameters) {
    const material = new THREE.MeshStandardMaterial({
      roughness: 0.85,
      metalness: 0,
      fog: false,
      ...params,
    })
    this.materials.push(material)
    this.litMaterials.push(material)
    return material
  }

  private colored(color: string) {
    let material = this.byColor.get(color)
    if (!material) {
      material = this.lit({ color, emissive: color })
      this.byColor.set(color, material)
    }
    return material
  }

  private textured(canvas: HTMLCanvasElement) {
    const map = this.texture(canvas)
    return this.lit({ map, emissive: 0xffffff, emissiveMap: map })
  }

  private wood(wood: Wood, w: number, h: number, tileUnits: number) {
    const material = this.textured(buildWoodTile(wood, 1024, hexToRgba))
    const map = material.map!
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.repeat.set(w / tileUnits, h / tileUnits)
    return material
  }
}

function hexToRgba(hex: string, alpha = 1) {
  const value = parseInt(hex.slice(1), 16)
  return `rgba(${value >> 16}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`
}

function createSquareCanvas(size: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  return { canvas, ctx: canvas.getContext('2d')! }
}

function createShadowCanvas(round: boolean) {
  const { canvas, ctx } = createSquareCanvas(128)
  // Вложенные прямоугольники складываются в плавный спад к краю.
  const steps = 16
  ctx.fillStyle = 'rgba(0, 0, 0, 0.055)'
  for (let i = 1; i <= steps; i += 1) {
    ctx.beginPath()
    ctx.roundRect(i, i, 128 - i * 2, 128 - i * 2, round ? 64 - i : 18 - i)
    ctx.fill()
  }
  return canvas
}

function createGlowCanvas() {
  const { canvas, ctx } = createSquareCanvas(256)
  const glow = ctx.createRadialGradient(128, 128, 0, 128, 128, 128)
  glow.addColorStop(0, 'rgba(255, 205, 130, 0.5)')
  glow.addColorStop(0.4, 'rgba(255, 205, 130, 0.2)')
  glow.addColorStop(1, 'rgba(255, 205, 130, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 256, 256)
  return canvas
}

function createDieFaceCanvas(pips: number) {
  const { canvas, ctx } = createSquareCanvas(64)
  ctx.fillStyle = '#ded3b8'
  ctx.fillRect(0, 0, 64, 64)
  ctx.fillStyle = '#2a1f18'
  for (const [x, y] of dieSpots(pips)) {
    ctx.beginPath()
    ctx.arc(32 + x * 16, 32 + y * 16, 6, 0, Math.PI * 2)
    ctx.fill()
  }
  return canvas
}
