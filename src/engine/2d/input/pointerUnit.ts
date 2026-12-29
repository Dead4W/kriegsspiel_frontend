import type {world} from '@/engine/world/world'
import type {vec2} from '@/engine/types'
import type {BaseUnit} from '@/engine/units/baseUnit'
import {CLIENT_SETTING_KEYS} from '@/enums/clientSettingsKeys.ts'
import {getUnitNumberParam} from '@/engine/resourcePack/units.ts'
import {RoomGameStage} from "@/enums/roomStage.ts";
import {Team} from "@/enums/teamKeys.ts";
import {emitUnitCommandRequest} from "@/engine/2d/input/unitCommandBus";
import {UnitCommandTypes} from "@/engine/units/enums/UnitCommandTypes.ts";
import {
  getUnitsEligibleForDirectViewOrder,
  isPlayerDirectViewOrderContext
} from "@/engine/units/directViewOrderRules.ts";
import { InputLifecycle } from '@/engine/input/lifecycle'
import { capturePointer, releasePointer } from '@/engine/input/pointerCapture'
import { canWriteGameState } from '@/game/roomGuards.ts'
import { canPlayerMutateUnit, wouldPlanningMoveOverlap } from '@/game/planningSpawns'
import { clamp } from '@/engine/math'

export function bindUnitInteraction(
  canvas: HTMLCanvasElement,
  w: world
) {
  const lifecycle = new InputLifecycle()
  let mode: 'idle' | 'drag' | 'select' | 'commandDrag' = 'idle'

  let startWorld: vec2 | null = null
  let currentWorld: vec2 | null = null

  let ctrlKeyActive = false
  let shiftKeyActive = false

  // preview-база
  const previewBaseSelection = new Set<string>()
  const previewBaseFutureSelection = new Set<string>()

  // drag
  const dragOrigin = new Map<string, vec2>()
  let commandDragPrepared = false
  let commandDragLastRouteAnchor: vec2 | null = null

  const unitPickRadius = (unit?: BaseUnit) => {
    const mapScale = Math.max(0.0001, Number(w.map.metersPerPixel) || 1) / 2
    const width = 30 * (getUnitNumberParam(unit?.type ?? '', 'renderWidthMult') ?? 1)
    const height = 15 * (getUnitNumberParam(unit?.type ?? '', 'renderHeightMult') ?? 1)
    return Math.max(width, height) / 2
      * (window.CLIENT_SETTINGS[CLIENT_SETTING_KEYS.SIZE_UNIT] ?? 1)
      / mapScale
  }
  let commandDragHasInitialEmit = false
  const COMMAND_DRAG_ROUTE_STEP_METERS = 45

  // screen coords
  let screenX = 0
  let screenY = 0

  let rafId: number | null = null
  let dirty = false

  /* ================= RAF ================= */

  function requestTick() {
    if (rafId == null) {
      rafId = requestAnimationFrame(tick)
    }
  }

  function isAdminCommandActive() {
    const ordersDiv = document.querySelector('.orders-root div')
    return window.PLAYER.team === Team.ADMIN
    && window.ROOM_WORLD.stage === RoomGameStage.WAR
    && ordersDiv && !ordersDiv.classList.contains('orders-buttons')
  }

  function isHardModeEnabled() {
    return shiftKeyActive
  }

  function playerrIsAllowOrder() {
    return isPlayerDirectViewOrderContext()
  }

  function playerSelectedIsAllowOrder() {
    return getUnitsEligibleForDirectViewOrder(w.units.getSelected()).length > 0
  }

  function isPlayerToolActive() {
    const ordersDiv = document.querySelector('.orders-root div')
    const isOrderPanelOpen = !!ordersDiv && !ordersDiv.classList.contains('orders-buttons')
    if (!isOrderPanelOpen) return false
    return playerrIsAllowOrder() && playerSelectedIsAllowOrder()
  }

  function isCommandToolActive() {
    return isAdminCommandActive() || isPlayerToolActive()
  }

  function shouldDragAsCommand() {
    const isAdminCommandDrag = window.PLAYER.team === Team.ADMIN
      && window.ROOM_WORLD.stage === RoomGameStage.WAR
      && !isHardModeEnabled()
    if (isAdminCommandDrag) return true

    return playerrIsAllowOrder()
      && playerSelectedIsAllowOrder()
  }

  function resolveHouseMagnetTarget(pos: vec2): vec2 {
    const metersPerPixel = Math.max(0.01, Number(w.map.metersPerPixel) || 1)
    const houseSearchRadiusPx = Math.max(1, Math.round(50 / metersPerPixel))
    const nearestHouse = w.findNearestObjectComponentCenter(
      pos,
      ['building', 'red_building'],
      houseSearchRadiusPx
    )
    return nearestHouse?.center ?? pos
  }

  function getCommandDragRouteStepPx() {
    const metersPerPixel = Math.max(0.0001, Number(w.map.metersPerPixel) || 1)
    return COMMAND_DRAG_ROUTE_STEP_METERS / metersPerPixel
  }

  function tick() {
    rafId = null
    if (!dirty || !startWorld) return
    dirty = false

    currentWorld = w.camera.screenToWorld({ x: screenX, y: screenY })
    if (!currentWorld) return

    // ===== DRAG =====
    if (mode === 'drag') {
      const dx = currentWorld.x - startWorld.x
      const dy = currentWorld.y - startWorld.y
      const selected = w.units.getSelected()
      const moving = selected.filter((unit) => canPlayerMutateUnit(unit))
      const destinationOf = (unit: { id: string }) => {
        const origin = dragOrigin.get(unit.id)!
        return {
          x: clamp(origin.x + dx, 0, w.map.width),
          y: clamp(origin.y + dy, 0, w.map.height),
        }
      }

      // A group keeps its spacing. If any member would land on a unit that
      // stays put, the whole drag waits rather than splitting the formation
      // into an overlap.
      if (wouldPlanningMoveOverlap(moving, destinationOf)) return

      for (const u of selected) {
        const origin = dragOrigin.get(u.id)!
        const from = u.pos
        u.move({ x: origin.x + dx, y: origin.y + dy })
        if (u.pos !== from) w.drags.record(u, from)
      }

      w.events.emit('changed', { reason: 'drag' })
      return
    }

    // ===== COMMAND DRAG (admin war, hard mode off) =====
    if (mode === 'commandDrag') {
      const dx = currentWorld.x - startWorld.x
      const dy = currentWorld.y - startWorld.y
      const dist = Math.hypot(dx, dy)

      // don't open/refresh command for tiny movements
      if (dist < 3) return

      // Prepare once: if unit is NOT futureSelected, reset its Move chain.
      // This must happen only when drag actually starts (dist>=3),
      // otherwise a simple click would unexpectedly clear planned moves.
      if (!commandDragPrepared) {
        commandDragPrepared = true
        for (const u of w.units.getSelected()) {
          if (u.futureSelected) continue
          const nonMove = u
            .getCommands()
            .filter((cmd) => cmd.type !== UnitCommandTypes.Move)
          u.setCommands(nonMove)
        }
      }

      const selected = w.units.getSelected()
      if (!selected.length) return

      // Drag semantics: translate whole selection (formation).
      let cx = 0
      let cy = 0
      for (const u of selected) {
        const origin = dragOrigin.get(u.id) ?? u.futurePos ?? u.pos
        cx += origin.x
        cy += origin.y
        if (u.selected && !u.futureSelected) {
          u.futureSelected = true;
        }
      }
      const center = { x: cx / selected.length, y: cy / selected.length }
      const rawTarget = { x: center.x + dx, y: center.y + dy }
      const magneticTarget = selected.length === 1
        ? resolveHouseMagnetTarget(rawTarget)
        : rawTarget
      const target = magneticTarget

      let appendPoint = false
      let shouldEmit = false
      if (!commandDragLastRouteAnchor) {
        commandDragLastRouteAnchor = { ...target }
        shouldEmit = true
      } else {
        const toLast = Math.hypot(
          target.x - commandDragLastRouteAnchor.x,
          target.y - commandDragLastRouteAnchor.y
        )
        if (toLast >= getCommandDragRouteStepPx()) {
          appendPoint = true
          commandDragLastRouteAnchor = { ...target }
          shouldEmit = true
        } else if (!commandDragHasInitialEmit) {
          shouldEmit = true
        }
      }

      if (!shouldEmit) return
      commandDragHasInitialEmit = true

      emitUnitCommandRequest({
        command: UnitCommandTypes.Move,
        move: {
          pos: target,
          append: appendPoint,
          moveMode: 'formation',
          openEnvMenu: false,
        },
      })
      return
    }

    // ===== SELECT PREVIEW =====
    if (mode === 'select') {
      for (const u of w.units.list()) {
        u.previewSelected = previewBaseSelection.has(u.id)
        u.previewFutureSelected = previewBaseFutureSelection.has(u.id)
      }

      w.units.selectInRect(startWorld, currentWorld, true, unitPickRadius)

      if (ctrlKeyActive) {
        // CTRL → exclude
        for (const u of w.units.list()) {
          // попал в рамку → убираем
          if (u.previewSelected && !previewBaseSelection.has(u.id)) {
            u.previewSelected = false
          }
          if (u.previewFutureSelected && !previewBaseFutureSelection.has(u.id)) {
            u.previewFutureSelected = false
          }
        }
      }

      w.selections.setFrame(startWorld, currentWorld)
      w.overlay.set('selection', [
        {
          type: 'rect',
          from: startWorld,
          to: currentWorld,
          color: '#3cff00',
          width: 1,
          fillColor: 'rgba(60,255,0,0.15)',
        },
      ])
    }
  }

  /* ================= EVENTS ================= */

  const onPointerMove = (e: PointerEvent) => {
    if (window.INPUT.IGNORE_UNIT_INTERACTION) {
      // If something else captured pointer (e.g. paint tool),
      // cancel any active unit interaction immediately.
      if (mode !== 'idle') cleanup(e.pointerId)
      return
    }
    screenX = e.clientX
    screenY = e.clientY
    dirty = true
    requestTick()
  }
  lifecycle.listen(canvas, 'pointermove', onPointerMove)

  const offCamera = w.events.on('camera', () => {
    dirty = true
    requestTick()
  })
  lifecycle.add(offCamera)

  const offChanged = w.events.on('changed', ({ reason }) => {
    if (reason === 'camera') {
      dirty = true
      requestTick()
    }
  })
  lifecycle.add(offChanged)

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return

    const worldPos = w.camera.screenToWorld({
      x: e.clientX,
      y: e.clientY,
    })

    let hit = w.units.pickAt(
      worldPos,
      unitPickRadius()
    )
    let isFutureHit = false;
    if (!hit) {
      hit = w.units.pickAt(
        worldPos,
        unitPickRadius(),
        true
      )
      if (hit) isFutureHit = true;
    }

    // ===== CLICK ON UNIT =====
    if (hit) {
      const wasSelected = hit.selected

      if (e.ctrlKey) {
        // CTRL → toggle off
        if (isFutureHit) {
          hit.futureSelected = false;
          hit.selected = false;
        } else if (!hit.isFutureSelected()) {
          hit.selected = false;
        }
      } else if (e.shiftKey || isCommandToolActive()) {
        if (isFutureHit) {
          hit.futureSelected = true;
          hit.selected = true;
        } else if (!hit.isFutureSelected()) {
          hit.selected = true
        }
        // SHIFT → add
      } else {
        // обычный клик
        if (!wasSelected) {
          // клик по НЕвыделенному → сбрасываем всё
          w.units.clearSelection()
          if (isFutureHit) {
            hit.futureSelected = true;
            hit.selected = true;
          } else if (!hit.isFutureSelected()) {
            hit.selected = true;
          }
        }
        // если wasSelected === true → ничего не делаем (drag существующего selection)
      }

      const isCommandDrag = shouldDragAsCommand()
      if (!canWriteGameState()) {
        w.events.emit('changed', { reason: 'select' })
        return
      }
      mode = isCommandDrag ? 'commandDrag' : 'drag'
      startWorld = worldPos
      dragOrigin.clear()
      commandDragPrepared = false
      commandDragLastRouteAnchor = null
      commandDragHasInitialEmit = false

      for (const u of w.units.getSelected()) {
        const origin = isCommandDrag
          ? (u.futureSelected ? (u.futurePos ?? u.pos) : u.pos)
          : u.pos
        dragOrigin.set(u.id, { ...origin })
      }

      capturePointer(canvas, e.pointerId)
      w.events.emit('changed', { reason: 'select' })
      return
    }

    // ===== EMPTY → RECT =====
    mode = 'select'
    startWorld = worldPos
    previewBaseSelection.clear()
    previewBaseFutureSelection.clear()

    if (e.shiftKey || isCommandToolActive()) {
      // SHIFT → include (сохраняем базу)
      for (const u of w.units.list()) {
        if (u.selected) previewBaseSelection.add(u.id)
        if (u.futureSelected) previewBaseFutureSelection.add(u.id)
      }
    } else if (e.ctrlKey) {
      // CTRL → exclude (база = текущее выделение)
      for (const u of w.units.list()) {
        if (u.selected) previewBaseSelection.add(u.id)
        if (u.futureSelected) previewBaseFutureSelection.add(u.id)
      }
    } else {
      // обычное выделение
      w.units.clearSelection()
    }


    capturePointer(canvas, e.pointerId)
  }
  lifecycle.listen(canvas, 'pointerdown', onPointerDown)

  const onPointerUp = (e: PointerEvent) => {
    if (window.INPUT.IGNORE_UNIT_INTERACTION) {
      if (mode !== 'idle') cleanup(e.pointerId)
      return
    }
    if (mode === 'commandDrag' && startWorld) {
      const endWorld = w.camera.screenToWorld({ x: e.clientX, y: e.clientY })
      const dx = endWorld.x - startWorld.x
      const dy = endWorld.y - startWorld.y
      const dist = Math.hypot(dx, dy)

      const selected = w.units.getSelected()
      // tiny movement = treat as click (no order)
      if (selected.length && dist >= 3) {
        if (!commandDragPrepared) {
          commandDragPrepared = true
          for (const u of selected) {
            if (u.futureSelected) continue
            const nonMove = u
              .getCommands()
              .filter((cmd) => cmd.type !== UnitCommandTypes.Move)
            u.setCommands(nonMove)
          }
        }
        let cx = 0
        let cy = 0
        for (const u of selected) {
          const origin = dragOrigin.get(u.id) ?? u.futurePos ?? u.pos
          cx += origin.x
          cy += origin.y
        }
        const center = { x: cx / selected.length, y: cy / selected.length }
        const rawTarget = { x: center.x + dx, y: center.y + dy }
        const magneticTarget = selected.length === 1
          ? resolveHouseMagnetTarget(rawTarget)
          : rawTarget
        const target = magneticTarget

        emitUnitCommandRequest({
          command: UnitCommandTypes.Move,
          move: {
            pos: target,
            append: false,
            moveMode: 'formation',
            openEnvMenu: false,
            autoConfirm: !playerrIsAllowOrder(),
          },
        })
      }
    }
    if (mode === 'select') {
      for (const u of w.units.list()) {
        if (e.ctrlKey) {
          // CTRL → exclude
          if (u.previewSelected) {
            u.selected = false
          }
          if (u.previewFutureSelected) {
            u.selected = false
            u.futureSelected = false
          }
        } else {
          // SHIFT / обычный → include
          if (u.previewSelected) {
            u.selected = true
          }
          if (u.previewFutureSelected) {
            u.selected = true
            u.futureSelected = true
          }
        }
        u.previewSelected = false
        u.previewFutureSelected = false
      }
    }

    if (mode !== 'idle') {
      cleanup(e.pointerId)
      w.events.emit('changed', { reason: 'select' })
    }
  }
  lifecycle.listen(canvas, 'pointerup', onPointerUp)

  const onPointerLeave = () => {
    if (window.INPUT.IGNORE_UNIT_INTERACTION) {
      cleanup()
      return
    }
    cleanup()
  }
  lifecycle.listen(canvas, 'pointerleave', onPointerLeave)

  const ROTATE_STEP = Math.PI / 32
  function onWheel(e: WheelEvent) {
    if (!canWriteGameState()) return
    if (window.INPUT.IGNORE_UNIT_INTERACTION) return
    if (mode !== 'drag' && mode !== 'commandDrag') return
    const selected = w.units.getSelected()
    if (selected.length !== 1) return
    if (window.PLAYER.team === Team.ADMIN && w.stage === RoomGameStage.WAR && !shiftKeyActive) return

    const u = selected[0]!
    const delta = e.deltaY > 0 ? ROTATE_STEP : -ROTATE_STEP
    const a = u.angle + delta
    const tau = Math.PI * 2
    u.angle = ((a % tau) + tau) % tau
    u.setDirty()
    w.events.emit('changed', { reason: 'unit' })
    e.preventDefault()
    e.stopPropagation()
  }
  lifecycle.listen(window, 'wheel', onWheel, { passive: false, capture: true })

  const onDblClick = (e: MouseEvent) => {
    const worldPos = w.camera.screenToWorld({
      x: e.clientX,
      y: e.clientY,
    })

    const hit = w.units.pickAt(
      worldPos,
      unitPickRadius()
    )

    if (!hit) return

    if (!shiftKeyActive && !isCommandToolActive()) {
      for (const u of w.units.list()) {
        if (u.id != hit.id) {
          u.selected = false
        }
      }
    }

    const cam = w.camera
    const CAMERA_OFFSET = 0.95

    const vp = cam.viewport

    // центр экрана → мир
    const centerWorld = cam.screenToWorld({
      x: vp.x * 0.5,
      y: vp.y * 0.5,
    })
    if (!centerWorld) return

    // 10% от viewport
    const halfW = (vp.x * CAMERA_OFFSET * 0.5) / cam.zoom
    const halfH = (vp.y * CAMERA_OFFSET * 0.5) / cam.zoom

    const minX = centerWorld.x - halfW
    const maxX = centerWorld.x + halfW
    const minY = centerWorld.y - halfH
    const maxY = centerWorld.y + halfH

    for (const u of w.units.list()) {
      if (u.type !== hit.type) continue
      if (u.team !== hit.team) continue

      const { x, y } = u.pos

      if (
        x >= minX &&
        x <= maxX &&
        y >= minY &&
        y <= maxY
      ) {
        u.selected = true
      }
    }

    w.events.emit('changed', { reason: 'select' })
  }
  lifecycle.listen(canvas, 'dblclick', onDblClick)

  function cleanup(pointerId?: number) {
   if (mode !== 'idle') {
     previewBaseSelection.clear()
     previewBaseFutureSelection.clear()
     dragOrigin.clear()
     commandDragPrepared = false
     commandDragLastRouteAnchor = null
     commandDragHasInitialEmit = false
     startWorld = null
     currentWorld = null
     dirty = false
     mode = 'idle'

     w.overlay.clear('selection')
     w.selections.endFrame()
     w.drags.release()
     if (pointerId != null) {
       releasePointer(canvas, pointerId)
     }
   }
  }

  /* ================= DELETE ================= */

  function onKeyDown(e: KeyboardEvent) {
    if (e.ctrlKey) ctrlKeyActive = true
    if (e.shiftKey) shiftKeyActive = true
    if (e.key !== 'Delete' || e.repeat) return
    if (window.INPUT.IGNORE_UNIT_INTERACTION) return
    if (!canWriteGameState()) return

    const selected = w.units.getSelected()
    if (!selected.length) return

    for (const u of selected) {
      if (!canPlayerMutateUnit(u)) continue
      w.units.remove(u.id)
    }

    w.overlay.clear('selection')
    w.overlay.clear('command')
    w.events.emit('changed', { reason: 'delete' })
  }

  function onKeyUp(e: KeyboardEvent) {
    if (!e.ctrlKey) ctrlKeyActive = false
    if (!e.shiftKey) shiftKeyActive = false
  }

  lifecycle.listen(window, 'keydown', onKeyDown)
  lifecycle.listen(window, 'keyup', onKeyUp)

  return () => {
    cleanup()
    if (rafId != null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    lifecycle.dispose()
  }
}
