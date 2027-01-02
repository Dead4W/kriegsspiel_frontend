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
import { add, centerOf, clamp, normalizeAngle, rotateVec2, sub } from '@/engine/math'
import { getFormationDraft, pickFormationDraft, type FormationDraft } from '@/engine/2d/input/formationDraft'
import {
  drawRotationHandle,
  getRotationHandle,
  isRotationHandleHit,
  type RotationHandle,
} from '@/engine/2d/input/rotationHandle'
import { rotateUnitsInPlace } from '@/game/unitRotation'

const ROTATE_STEP = Math.PI / 32

/** Below this the press is a click, not a drag */
const DRAG_START_SCREEN_PX = 4

type CommandDrag = {
  /** Centre of the formation when it was grabbed */
  center: vec2
  isSingleUnit: boolean
  /** An order already open in the panel is being adjusted */
  isDraft: boolean
  isStarted: boolean
}

type RotationDrag = {
  center: vec2
  cursorAngle: number
  isOrder: boolean
  /** Direct turn: done so far, and what the units had no room for yet */
  turn: number
  pendingTurn: number
}

export function bindUnitInteraction(
  canvas: HTMLCanvasElement,
  w: world
) {
  const lifecycle = new InputLifecycle()
  let mode: 'idle' | 'drag' | 'select' | 'commandDrag' | 'rotate' = 'idle'

  let startWorld: vec2 | null = null
  let currentWorld: vec2 | null = null

  let ctrlKeyActive = false
  let shiftKeyActive = false

  // preview-база
  const previewBaseSelection = new Set<string>()
  const previewBaseFutureSelection = new Set<string>()

  // drag
  const dragOrigin = new Map<string, vec2>()
  let dragCenter: vec2 = { x: 0, y: 0 }
  let dragRotation = 0
  let appliedDragRotation = 0
  let commandDrag: CommandDrag | null = null
  let rotationDrag: RotationDrag | null = null
  let rotationHandle: RotationHandle | null = null
  let handleCursor: 'grab' | 'grabbing' | null = null

  const unitPickRadius = (unit?: BaseUnit) => {
    const mapScale = Math.max(0.0001, Number(w.map.metersPerPixel) || 1) / 2
    const width = 30 * (getUnitNumberParam(unit?.type ?? '', 'renderWidthMult') ?? 1)
    const height = 15 * (getUnitNumberParam(unit?.type ?? '', 'renderHeightMult') ?? 1)
    return Math.max(width, height) / 2
      * (window.CLIENT_SETTINGS[CLIENT_SETTING_KEYS.SIZE_UNIT] ?? 1)
      / mapScale
  }

  // screen coords
  let screenX = 0
  let screenY = 0
  let startScreen: vec2 = { x: 0, y: 0 }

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

  function startCommandDrag(draft: FormationDraft | null, isFutureHit: boolean) {
    const isPlayer = playerrIsAllowOrder()
    const selected = w.units.getSelected()
    const units = isPlayer ? getUnitsEligibleForDirectViewOrder(selected) : selected
    // A player's order replaces the queue, so it starts from where the units
    // are; the umpire's one is added after the moves of the grabbed ghosts.
    const origins = units.map((u) => {
      const isFromFuture = isPlayer ? isFutureHit : u.futureSelected
      return isFromFuture ? (u.futurePos ?? u.pos) : u.pos
    })
    commandDrag = {
      center: draft ? { ...draft.center } : centerOf(origins),
      isSingleUnit: units.length === 1,
      isDraft: draft != null,
      isStarted: false,
    }
  }

  /** The umpire's units grabbed by their bodies get a new route instead of a longer one. */
  function resetMovesOfGrabbedUnits() {
    if (playerrIsAllowOrder()) return
    for (const u of w.units.getSelected()) {
      if (u.futureSelected) continue
      u.setCommands(u.getCommands().filter((cmd) => cmd.type !== UnitCommandTypes.Move))
      u.futureSelected = true
    }
    // The order panel measures the formation from the planned positions.
    w.events.emit('changed', { reason: 'select' })
  }

  /** One drag is one leg: the formation follows the cursor and is ordered as a whole. */
  function updateCommandDrag(screen: vec2, isReleased = false) {
    if (!commandDrag || !startWorld || !w.units.getSelected().length) return

    if (!commandDrag.isStarted) {
      if (Math.hypot(screen.x - startScreen.x, screen.y - startScreen.y) < DRAG_START_SCREEN_PX) return
      beginCommandDrag(commandDrag)
    }

    const rawTarget = add(commandDrag.center, sub(w.camera.screenToWorld(screen), startWorld))
    emitUnitCommandRequest({
      command: UnitCommandTypes.Move,
      move: {
        pos: commandDrag.isSingleUnit ? resolveHouseMagnetTarget(rawTarget) : rawTarget,
        append: false,
        moveMode: 'formation',
        openEnvMenu: false,
        autoConfirm: isReleased && !commandDrag.isDraft && !playerrIsAllowOrder(),
      },
    })
  }

  function requestFormationRotation(delta: number) {
    emitUnitCommandRequest({ command: UnitCommandTypes.Move, rotateFormationBy: delta })
  }

  function refreshRotationHandle() {
    rotationHandle = getRotationHandle(w, rotationDrag?.turn)
    drawRotationHandle(w, rotationHandle)
    refreshHandleCursor()
  }

  /** Touches the cursor only on a change: the camera drag sets its own. */
  function refreshHandleCursor() {
    const isHovered = mode === 'idle'
      && rotationHandle != null
      && isRotationHandleHit(rotationHandle, w.camera.screenToWorld({ x: screenX, y: screenY }))
    const next = mode === 'rotate' ? 'grabbing' : isHovered ? 'grab' : null
    if (next === handleCursor) return
    handleCursor = next
    canvas.style.cursor = next ?? 'default'
  }

  function updateRotationDrag(drag: RotationDrag, cursor: vec2) {
    const cursorAngle = Math.atan2(cursor.y - drag.center.y, cursor.x - drag.center.x)
    const delta = normalizeAngle(cursorAngle - drag.cursorAngle + Math.PI) - Math.PI
    drag.cursorAngle = cursorAngle
    if (!delta) return

    if (drag.isOrder) {
      requestFormationRotation(delta)
      return
    }
    drag.pendingTurn += delta
    if (!rotateUnitsInPlace(w.units.getSelected(), drag.pendingTurn)) return
    drag.turn += drag.pendingTurn
    drag.pendingTurn = 0
    w.events.emit('changed', { reason: 'unit' })
  }

  function beginCommandDrag(drag: CommandDrag) {
    drag.isStarted = true
    if (!drag.isDraft) resetMovesOfGrabbedUnits()
  }

  function tick() {
    rafId = null
    if (!dirty || !startWorld) return
    dirty = false

    currentWorld = w.camera.screenToWorld({ x: screenX, y: screenY })
    if (!currentWorld) return

    if (mode === 'rotate' && rotationDrag) {
      updateRotationDrag(rotationDrag, currentWorld)
      return
    }

    // ===== DRAG =====
    if (mode === 'drag') {
      const dx = currentWorld.x - startWorld.x
      const dy = currentWorld.y - startWorld.y
      const selected = w.units.getSelected()
      const moving = selected.filter((unit) => canPlayerMutateUnit(unit))
      const destinationOf = (unit: { id: string }) => {
        const offset = rotateVec2(sub(dragOrigin.get(unit.id)!, dragCenter), dragRotation)
        return {
          x: clamp(dragCenter.x + offset.x + dx, 0, w.map.width),
          y: clamp(dragCenter.y + offset.y + dy, 0, w.map.height),
        }
      }

      // A group keeps its spacing. If any member would land on a unit that
      // stays put, the whole drag waits rather than splitting the formation
      // into an overlap.
      if (wouldPlanningMoveOverlap(moving, destinationOf)) return

      for (const u of selected) {
        const from = u.pos
        u.move(destinationOf(u))
        if (u.pos !== from) w.drags.record(u, from)
      }

      const turn = dragRotation - appliedDragRotation
      if (turn) {
        appliedDragRotation = dragRotation
        for (const u of moving) {
          u.angle = normalizeAngle(u.angle + turn)
          u.setDirty()
        }
      }

      w.events.emit('changed', { reason: turn ? 'unit' : 'drag' })
      return
    }

    // ===== COMMAND DRAG (admin war, hard mode off) =====
    if (mode === 'commandDrag') {
      updateCommandDrag({ x: screenX, y: screenY })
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
    refreshHandleCursor()
    dirty = true
    requestTick()
  }
  lifecycle.listen(canvas, 'pointermove', onPointerMove)

  const offCamera = w.events.on('camera', () => {
    refreshRotationHandle()
    dirty = true
    requestTick()
  })
  lifecycle.add(offCamera)

  const offChanged = w.events.on('changed', ({ reason }) => {
    refreshRotationHandle()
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

    startScreen = { x: e.clientX, y: e.clientY }
    screenX = e.clientX
    screenY = e.clientY

    // ===== ROTATION HANDLE =====
    const handle = getRotationHandle(w)
    if (handle && isRotationHandleHit(handle, worldPos)) {
      mode = 'rotate'
      startWorld = worldPos
      rotationDrag = {
        center: { ...handle.center },
        cursorAngle: Math.atan2(worldPos.y - handle.center.y, worldPos.x - handle.center.x),
        isOrder: getFormationDraft() != null || shouldDragAsCommand(),
        turn: 0,
        pendingTurn: 0,
      }
      refreshHandleCursor()
      capturePointer(canvas, e.pointerId)
      return
    }

    // ===== GHOST OF THE ORDER BEING PREPARED =====
    const draft = e.ctrlKey || e.shiftKey || !canWriteGameState()
      ? null
      : pickFormationDraft(worldPos, unitPickRadius())
    if (draft) {
      mode = 'commandDrag'
      startWorld = worldPos
      startCommandDrag(draft, false)
      capturePointer(canvas, e.pointerId)
      return
    }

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
      if (isCommandDrag) {
        startCommandDrag(null, isFutureHit)
      } else {
        dragOrigin.clear()
        for (const u of w.units.getSelected()) dragOrigin.set(u.id, { ...u.pos })
        // Only the units that do move define the centre they turn around.
        const moving = w.units.getSelected().filter((unit) => canPlayerMutateUnit(unit))
        dragCenter = centerOf(moving.map((unit) => unit.pos))
        dragRotation = 0
        appliedDragRotation = 0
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
    if (mode === 'commandDrag') {
      updateCommandDrag({ x: e.clientX, y: e.clientY }, true)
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

  /** The wheel turns whatever is being dragged: a unit or the whole formation. */
  function onWheel(e: WheelEvent) {
    if (!canWriteGameState()) return
    if (window.INPUT.IGNORE_UNIT_INTERACTION) return
    if (mode !== 'drag' && mode !== 'commandDrag') return
    // With Shift held some platforms scroll along X.
    const scroll = e.deltaY || e.deltaX
    if (!scroll) return

    const delta = scroll > 0 ? ROTATE_STEP : -ROTATE_STEP
    if (commandDrag) {
      if (!commandDrag.isStarted) beginCommandDrag(commandDrag)
      requestFormationRotation(delta)
    } else {
      dragRotation += delta
    }
    dirty = true
    requestTick()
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
     commandDrag = null
     rotationDrag = null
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
    w.overlay.clear('rotation')
    if (rafId != null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    lifecycle.dispose()
  }
}
