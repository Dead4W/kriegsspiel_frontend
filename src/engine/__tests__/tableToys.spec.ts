import { cursorregistry } from '../world/cursorregistry'
import { playbackclock, PLAYBACK_MARGIN_MS } from '../world/playbackClock'
import { Team } from '@/enums/teamKeys'
import { dieFaces, dieRotation, visibleFaces } from '../world/dieRotation'
import { position } from '../world/deskMotion'
import { bindTableDrag } from '../input/tableDrag'
import { bindPointer } from '../2d/input/pointer'
import type { world } from '../world/world'
import { CLIENT_SETTING_KEYS } from '@/enums/clientSettingsKeys'
import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { createTableRoom } from '../3d/render/tableRoom'
import { TableToys, dieSpots, type TableAction } from '../world/tableToys'
import { fireCannon, shotFrames, shotLength } from '../world/cannonShot'
import { blocks, MOVABLES, movables, type Movable } from '../world/toyCatalog'
import { dragThrough } from '../world/deskPush'

describe('shared command desk', () => {
  it('rotates from each resting face to every outcome without swapping the pips', () => {
    for (const start of dieFaces) {
      const from = dieRotation('die1', start, 0)
      for (const end of dieFaces) {
        const at = (t: number) => dieRotation('die1', end, 1 - t, from)
        expect(visibleFaces(at(0)).map((f) => f.pips)).toEqual([start])
        expect(visibleFaces(at(1)).map((f) => f.pips)).toEqual([end])
        expect(visibleFaces(at(0.23)).length).toBeGreaterThan(1)
        let previous = from
        for (let i = 1; i <= 60; i++) {
          const current = at(i / 60)
          expect(previous.angleTo(current)).toBeLessThan(0.32)
          previous = current
        }
      }
    }
  })

  it('consumes toy presses in 2D while leaving the map to the unit controls', () => {
    const settings = window.CLIENT_SETTINGS
    window.CLIENT_SETTINGS = { ...settings, [CLIENT_SETTING_KEYS.SHOW_TABLE_INTERIOR]: true }
    const canvas = document.createElement('canvas')
    const tableToys = new TableToys()
    const camera = {
      bounds: { min: { x: 0, y: 0 }, max: { x: 1000, y: 800 } },
      screenToWorld: ({ x, y }: { x: number; y: number }) => ({ x: x - 200, y: y - 200 }),
    }
    const cursor = new cursorregistry()
    const unbind = bindPointer(canvas, { camera, tableToys, cursor } as unknown as world)
    let presses = 0
    canvas.addEventListener('pointerdown', () => presses++)
    const click = (x: number, y: number) => {
      for (const type of ['pointerdown', 'pointerup'])
        canvas.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y }))
    }
    try {
      click(55, 585)
      click(75, 105)
      click(1325, 1095)
      expect(tableToys.takeOutgoing().map((action) => action.item)).toEqual([
        'die1',
        'lamp',
        'compass',
      ])
      expect(presses).toBe(0)
      click(700, 600)
      expect(presses).toBe(1)
    } finally {
      unbind()
      window.CLIENT_SETTINGS = settings
    }
  })

  it('keeps the remote cursor and die together across drag packets and through release', () => {
    const settings = window.CLIENT_SETTINGS
    const player = window.PLAYER
    window.CLIENT_SETTINGS = { ...settings, [CLIENT_SETTING_KEYS.SHOW_TABLE_INTERIOR]: true }
    window.PLAYER = { name: 'alice', team: Team.RED }
    let now = 0
    const timer = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const canvas = document.createElement('canvas')
    const camera = {
      bounds: { min: { x: 0, y: 0 }, max: { x: 1000, y: 800 } },
      screenToWorld: ({ x, y }: { x: number; y: number }) => ({ x: x - 200, y: y - 200 }),
    }
    const cursor = new cursorregistry()
    const tableToys = new TableToys()
    const unbind = bindPointer(canvas, { camera, cursor, tableToys } as unknown as world)
    const clock = new playbackclock()
    const receiver = new TableToys(clock)
    const pointer = new cursorregistry(clock)
    const send = (type: string, t: number) => {
      now = t
      const event = new MouseEvent(type, { clientX: 55, clientY: 585 - t })
      Object.defineProperty(event, 'timeStamp', { value: t })
      canvas.dispatchEvent(event)
    }
    const sync = (start: number) => {
      const timeline = { id: 'alice', startedAt: 1000 + start, sentAt: 1000 + now }
      const [action] = tableToys.takeOutgoing(start, timeline)
      expect(action!.frames!.length).toBeGreaterThan(2)
      const packet = cursor.takeMoveFrames(start, now)
      expect(packet).not.toBeNull()
      receiver.apply(action!, now)
      pointer.upsertRemoteCursor({ ...packet!, timeline }, now)
    }
    function check(t: number) {
      const at = 150 + PLAYBACK_MARGIN_MS + t
      const die = receiver.frame(at).die1
      expect(die.remaining).toBe(0)
      expect(die.motion!.y).toBeCloseTo(-1.5 - t / 10)
      expect(pointer.getRemoteCursors(at)[0]!.pos.y).toBeCloseTo(400 + 10 * die.motion!.y)
    }
    try {
      send('pointerdown', 0)
      for (const t of [0, 50, 100, 150]) send('pointermove', t)
      sync(0)
      check(25)
      check(75)
      for (const t of [200, 250]) send('pointermove', t)
      send('pointerup', 300)
      sync(150)
      for (const t of [125, 149, 151, 175, 225, 275]) check(t)
      expect(receiver.frame(150 + PLAYBACK_MARGIN_MS + 310).die1.remaining).toBeGreaterThan(0)
    } finally {
      unbind()
      timer.mockRestore()
      window.CLIENT_SETTINGS = settings
      window.PLAYER = player
    }
  })

  it('places one die quietly, then flicks the other and shares its trajectory', () => {
    const canvas = document.createElement('canvas')
    const desk = { tw: 75, th: 59 }
    const a = new TableToys()
    const b = new TableToys()
    const unbind = bindTableDrag(
      canvas,
      (e) => ({ ...desk, x: e.clientX, y: e.clientY }),
      (e) => (e.clientY < 0 ? 'die1' : 'die2'),
      () => a,
    )
    function send(type: string, y: number, time: number) {
      const e = new MouseEvent(type, { clientX: -63, clientY: y })
      Object.defineProperty(e, 'timeStamp', { value: time })
      canvas.dispatchEvent(e)
    }
    try {
      send('pointerdown', -2, 0)
      send('pointermove', -12, 30)
      expect(position(a.frame(), desk, 'die1').y).toBe(-11.5)
      send('pointerup', -12, 350)
      const placed = a.frame().die1
      expect(placed).toMatchObject({ remaining: 0, face: 5 })
      a.takeOutgoing().forEach((m) => b.apply(m))
      send('pointerdown', 2, 400)
      send('pointermove', 6, 430)
      send('pointerup', 6, 435)
      const actions = a.takeOutgoing()
      expect(actions.map((m) => m.item)).toEqual(['die2'])
      actions.forEach((m) => b.apply(m))
      expect(a.frame().die1).toEqual(placed)
      expect(a.frame().die2.remaining).toBeGreaterThan(0)
      expect(position(a.frame(Infinity), desk, 'die2').y).toBeGreaterThan(6)
      expect(b.frame(Infinity)).toEqual(a.frame(Infinity))
    } finally {
      unbind()
    }
  })

  it('keeps the needle turning across rapid clicks within and between packets', () => {
    let now = 0
    const timer = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const sender = new TableToys()
    const viewer = new TableToys()
    const delay = 150 + PLAYBACK_MARGIN_MS
    const click = (t: number) => {
      now = t
      const origin = { x: 62.5, y: 49.5 }
      sender.beginDrag('compass', origin)
      sender.play('compass', { ...origin, vx: 0, vy: 0 })
    }
    const sync = (t: number) => {
      const [packet] = sender.takeOutgoing(t - 150, {
        id: 'alice',
        startedAt: 1000 + t - 150,
        sentAt: 1000 + t,
      })
      viewer.apply(packet!, t)
    }
    try {
      click(10)
      click(90)
      sync(150)
      const expected = [20, 89, 90, 105].map((t) => sender.frame(t).needle)
      expect([20, 89, 90, 105].map((t) => viewer.frame(t + delay).needle)).toEqual(expected)
      const before = viewer.frame(300).needle
      click(170)
      click(230)
      sync(300)
      expect(viewer.frame(300).needle).toBeCloseTo(before)
      for (const t of [170, 230]) {
        const diff = viewer.frame(t + delay).needle - viewer.frame(t + delay - 1).needle
        expect(Math.abs(Math.atan2(Math.sin(diff), Math.cos(diff)))).toBeLessThan(0.06)
      }
      expect(viewer.frame(500).needle).toBeCloseTo(sender.frame(500 - delay).needle)
      expect(viewer.frame(230 + delay + 1500).needle).toBe(0)
    } finally {
      timer.mockRestore()
    }
  })

  it('sends outcomes once, without echoing remote actions', () => {
    const a = new TableToys()
    const b = new TableToys()
    a.play('lamp')
    a.play('die1')
    a.play('compass')
    const actions = a.takeOutgoing()
    expect(actions).toHaveLength(3)
    actions.forEach((action) => b.apply(action))
    expect(b.frame().lamp).toBe(false)
    expect(b.frame().die1.remaining).toBeGreaterThan(0)
    expect(b.frame().needle).not.toBe(0)
    expect(b.frame(Infinity)).toEqual(a.frame(Infinity))
    expect(a.takeOutgoing()).toEqual([])
    expect(b.takeOutgoing()).toEqual([])
  })

  it('resolves concurrent rolls in either delivery order and ignores invalid faces', () => {
    const a = new TableToys()
    const b = new TableToys()
    const low = { item: 'die1' as const, stamp: 1, nonce: 0.1, value: 1 }
    const high = { ...low, nonce: 0.2, value: 6 }
    a.apply(low)
    a.apply(high)
    b.apply(high)
    b.apply(low)
    b.apply({ ...high, stamp: 2, value: 36 })
    expect(a.frame(Infinity)).toMatchObject({ die1: { face: 6 }, die2: { face: 3 } })
    expect(b.frame(Infinity)).toEqual(a.frame(Infinity))
  })

  it('picks the actual 3D objects and settles on the same faces as the 2D desk', () => {
    const scene = new THREE.Scene()
    const room = createTableRoom(scene)
    const bounds = { minX: -50, maxX: 50, minZ: -40, maxZ: 40 }
    const toys = new TableToys()
    const update = () => {
      room.update({
        enabled: true,
        bounds,
        sheets: [bounds],
        cellSize: 1,
        maxAnisotropy: 1,
        daylight: 1,
        skyColor: new THREE.Color(),
        toys: toys.frame(Infinity),
      })
      scene.updateMatrixWorld()
    }
    update()
    const ray = (x: number, z: number) =>
      new THREE.Raycaster(new THREE.Vector3(x, 80, z), new THREE.Vector3(0, -1, 0))
    expect(room.project(ray(2, 3))).toEqual({ x: 2, y: 3, tw: 75, th: 59 })
    expect(room.pick(ray(0, 0))).toBeNull()
    expect(room.pick(ray(-62.5, -49.5))).toBe('lamp')
    expect(room.pick(ray(62.5, 49.5))).toBe('compass')
    const die = ray(-64.5, -1.5)
    expect(room.pick(die)).toBe('die1')
    for (let face = 1; face <= 6; face++) {
      toys.apply({ item: 'die1', value: face, stamp: face, nonce: 0 })
      update()
      const hit = die.intersectObject(scene).find((h) => h.object.userData.toy === 'die1')!
      expect([3, 4, 5, 2, 1, 6][hit.face!.materialIndex]).toBe(face)
      expect(dieSpots(toys.frame().die1.face)).toHaveLength(face)
    }
    toys.play('die2', { x: -62, y: 16, vx: 0, vy: 0 }, true)
    update()
    expect(room.pick(ray(-62, 16))).toBe('die2')
    expect(room.pick(die)).toBe('die1')
    room.dispose()
  })

  it('ignores toys this client does not know', () => {
    const toys = new TableToys()
    const before = toys.frame(Infinity)
    for (const item of ['samovar', 'toString', '__proto__', undefined, 7])
      toys.apply({ item, value: 1, stamp: 1, nonce: 0 } as unknown as TableAction)
    expect(toys.frame(Infinity)).toEqual(before)
  })

  it('drinks the cup to the bottom and refills it', () => {
    const toys = new TableToys()
    const levels = Array.from({ length: 5 }, () => {
      toys.play('cup')
      return toys.frame(Infinity).cup.face
    })
    expect(levels).toEqual([3, 2, 1, 0, 4])
  })

  it('turns the cannon after the drag and shares the heading', () => {
    const desk = { tw: 75, th: 59 }
    const canvas = document.createElement('canvas')
    const a = new TableToys()
    const b = new TableToys()
    const unbind = bindTableDrag(
      canvas,
      (e) => ({ ...desk, x: e.clientX, y: e.clientY }),
      () => 'cannon',
      () => a,
    )
    try {
      for (const [type, x] of [
        ['pointerdown', 34],
        ['pointermove', 38],
        ['pointermove', 42],
        ['pointermove', 46],
        ['pointermove', 50],
      ] as const)
        canvas.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: 49 }))
      // Тянули вправо, хотя сначала пушка смотрела влево.
      const { angle } = a.frame(Infinity).cannon
      expect(Math.cos((angle * Math.PI) / 180)).toBeGreaterThan(0.9)
      a.takeOutgoing().forEach((action) => b.apply(action))
      expect(b.frame(Infinity)).toEqual(a.frame(Infinity))
    } finally {
      unbind()
    }
  })

  it('knocks over only the troops in the line of fire, the same for everyone', () => {
    vi.useFakeTimers()
    const desk = { tw: 75, th: 59 }
    try {
      const a = new TableToys()
      const b = new TableToys()
      const start = blocks.map((item) => position(a.frame(), desk, item))
      fireCannon(a, desk)
      expect(shotFrames(a.frame(), desk)).toHaveLength(1)
      vi.advanceTimersByTime(600)
      const sent = a.takeOutgoing()
      const hit = sent.map((action) => action.item)
      expect(hit).toContain('cannon')
      expect(hit).toContain('block4')
      expect(hit).not.toContain('block5')
      sent.forEach((action) => b.apply(action))
      const end = a.frame(Infinity)
      expect(b.frame(Infinity)).toEqual(end)
      blocks.forEach((item, i) => {
        const moved = position(end, desk, item).x < start[i]!.x - 2
        expect(moved).toBe(hit.includes(item))
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops the ball at the map and at the edge of the desk', () => {
    const desk = { tw: 75, th: 59 }
    expect(shotLength(desk, { x: 70, y: 49.5 }, 180)).toBe(126)
    expect(shotLength(desk, { x: 0, y: 49.5 }, 180)).toBeLessThan(72)
    expect(shotLength(desk, { x: 0, y: 49.5 }, 270)).toBeLessThan(6)
    expect(shotLength(desk, { x: 0, y: 49.5 }, 90)).toBeLessThan(6)
  })

  it('pushes the things in the way instead of stopping, and shares where they went', () => {
    const desk = { tw: 75, th: 59 }
    const canvas = document.createElement('canvas')
    const a = new TableToys()
    const b = new TableToys()
    const unbind = bindTableDrag(
      canvas,
      (e) => ({ ...desk, x: e.clientX, y: e.clientY }),
      () => 'cup',
      () => a,
    )
    const radius = (item: Movable) => MOVABLES[item].radius
    const send = (type: string, x: number, y: number) =>
      canvas.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y }))
    try {
      // Чашку ведут вниз по правому краю и влево сквозь компас, пушку и фигурки.
      send('pointerdown', 62.5, 0)
      const path = [
        [62.5, 20],
        [62.5, 49],
        [40, 49],
        [20, 49],
        [-10, 49],
      ] as const
      for (const [x, y] of path) {
        send('pointermove', x, y)
        const frame = a.frame()
        const cup = position(frame, desk, 'cup')
        expect(cup.x).toBeCloseTo(x)
        expect(cup.y).toBeCloseTo(y)
        for (const item of movables) {
          if (item === 'cup') continue
          const p = position(frame, desk, item)
          expect(Math.hypot(p.x - cup.x, p.y - cup.y)).toBeGreaterThan(
            radius(item) + radius('cup') - 0.02,
          )
          expect(Math.abs(p.x)).toBeLessThanOrEqual(desk.tw)
          expect(Math.abs(p.y)).toBeLessThanOrEqual(desk.th)
        }
      }
      const sent = a.takeOutgoing()
      expect(sent.map((action) => action.item)).toEqual(
        expect.arrayContaining(['cup', 'compass', 'cannon']),
      )
      sent.forEach((action) => b.apply(action))
      expect(b.frame(Infinity)).toEqual(a.frame(Infinity))
    } finally {
      unbind()
    }
  })

  it('slides around the lamp instead of sticking to it', () => {
    const desk = { tw: 75, th: 59 }
    const frame = new TableToys().frame()
    const lamp = { x: -62.5, y: -49.5 }
    const { pos } = dragThrough(frame, desk, 'die1', { x: -64.5, y: -30 }, { x: -60, y: -47 })
    expect(Math.hypot(pos.x - lamp.x, pos.y - lamp.y)).toBeCloseTo(8.31, 1)
    expect(pos.y).toBeGreaterThan(-47)
  })

  it('keeps every ball of rapid fire flying, here and for the others', () => {
    vi.useFakeTimers()
    const desk = { tw: 75, th: 59 }
    try {
      const a = new TableToys()
      const b = new TableToys()
      const began = performance.now()
      const cannon = position(a.frame(), desk, 'cannon')
      a.beginDrag('cannon', cannon)
      for (let i = 0; i < 3; i++) {
        fireCannon(a, desk)
        vi.advanceTimersByTime(40)
      }
      // Пушку сразу потащили дальше — уже выпущенные ядра это не отменяет.
      a.play('cannon', { x: cannon.x + 3, y: cannon.y, vx: 0, vy: 0 }, true)
      const local = shotFrames(a.frame(), desk)
      expect(local.map((shot) => Math.round(shot.age))).toEqual([120, 80, 40])
      expect(new Set(local.map((shot) => shot.ball)).size).toBe(3)

      const now = performance.now()
      const timeline = { id: 'alice', startedAt: 1000, sentAt: 1000 + now - began }
      a.takeOutgoing(began, timeline).forEach((action) => b.apply(action, now))
      const seen = shotFrames(b.frame(now + 120 + PLAYBACK_MARGIN_MS), desk)
      expect(seen).toHaveLength(3)
      seen.forEach((shot, i) => {
        expect(shot.age).toBeCloseTo(local[i]!.age)
        expect(shot.x).toBe(cannon.x)
      })
    } finally {
      vi.useRealTimers()
    }
  })
})
