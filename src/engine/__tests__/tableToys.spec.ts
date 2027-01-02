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
import { TableToys, dieSpots } from '../world/tableToys'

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
})
