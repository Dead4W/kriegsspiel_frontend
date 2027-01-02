import type {world} from '@/engine'
import {unitType, type vec2} from "@/engine";
import {getTeamColor} from '@/engine/2d/render/util.ts'
import {CLIENT_SETTING_KEYS} from '@/enums/clientSettingsKeys'
import {translate} from '@/i18n'
import {getPlayerColor, OWN_PLAYER_COLOR} from '@/game/playerColor.ts'
import {
  drawUnitVision,
  getUnitRenderDetailMinZoom,
} from "@/engine/2d/render/unitlayer/visionlayer.ts";
import {getUnitTexture} from "@/engine/assets/textures.ts";
import {
  AUTO_ATTACK_ICON,
  DIRECT_VIEW_CHAIN_ICON,
  DIRECT_VIEW_ICON,
  RETREAT_ICON,
  SUPPRESSION_ICON,
} from "@/engine/assets/icons.ts";
import {drawIconRow, layoutIconRow} from "@/engine/2d/render/unitlayer/iconRow.ts";
import {
  AttackEffects,
  type AttackEffectsFrame,
  type AttackPainter,
} from "@/engine/2d/render/unitlayer/attackEffects.ts";
import {AttackMarkers} from "@/engine/2d/render/unitlayer/attackMarkers.ts";
import {damageToIntensity, estimateAttackDamage} from "@/engine/units/attackIntensity.ts";
import {isSuppressionShown} from "@/engine/units/suppression.ts";
import {UnitCommandTypes} from "@/engine/units/enums/UnitCommandTypes.ts";
import type {BaseUnit} from "@/engine/units/baseUnit.ts";
import {getPlannedAngle} from "@/engine/units/plannedAngle.ts";
import type {MoveCommandState} from "@/engine/units/commands/moveCommand.ts";
import {AttackCommand, type AttackCommandState} from "@/engine/units/commands/attackCommand.ts";
import {debugPerformance} from "@/engine/debugPerformance.ts";
import {computeInaccuracyRadius} from "@/engine/units/modifiers/UnitInaccuracyModifier.ts";
import {ROOM_SETTING_KEYS} from "@/enums/roomSettingsKeys.ts";
import {isUnitFatigueShown} from "@/game/roomGuards.ts";
import {getInaccuracyAbility} from "@/engine/resourcePack/abilities.ts";
import {getEnvironmentIcon} from "@/engine/resourcePack/environment.ts";
import {getFormationIcon} from "@/engine/resourcePack/formations.ts";
import {getUnitNumberParam, getUnitStringParam} from "@/engine/resourcePack/units.ts";
import type {DirectViewObjectState} from "@/engine/types/directViewObjects.ts";
import {getFatigueConfig} from "@/engine/resourcePack/fatigue.ts";
import {isScreenPointVisible} from "@/engine/2d/render/culling.ts";
import {formatHpLostShort} from "@/engine/units/hpHistory.ts";

/** Used for enemy fire reported by an umpire that does not send intensity yet. */
const DEFAULT_OBSERVED_INTENSITY = 0.5

const GENERAL_FRAME_COLOR = '#ffd700'

function hpGradientColor(hpRatio: number) {
  const clamped = Math.max(0, Math.min(1, hpRatio))
  const percent = Math.round(clamped * 100)

  // <= 5% — всегда красный
  if (percent <= 5) {
    return '#ef4444'
  }

  const t = clamped

  const r = Math.round(239 + (34 - 239) * t)
  const g = Math.round(68 + (197 - 68) * t)
  const b = Math.round(68 + (94 - 68) * t)

  return `rgb(${r}, ${g}, ${b})`
}

export class unitlayer {
  static readonly BASE_UNIT_W = 30
  static readonly BASE_UNIT_H = 15
  /** Ниже этого масштаба текст и полосы не читаются и скрываются для невыбранных юнитов. */
  /** Высота подписей/иконок над юнитом и полос под ним, в базовых пикселях. */
  static readonly LABELS_SCREEN_MARGIN = 90

  unitTypesLabel: Map<unitType, string> = new Map()

  private unitScale: number = 1

  private attackEffects = new AttackEffects()
  private attackMarkers = new AttackMarkers()

  constructor() {
    for (const type of Object.values(unitType)) {
      this.unitTypesLabel.set(type, translate(`unit.${type}`))
    }
  }

  /** Размер юнита в координатах карты: базовый размер задан в метрах. */
  static getWorldSize(
    type: unitType,
    metersPerPixel: number,
    scale = 1
  ): { width: number; height: number } {
    const pixelScale = Math.max(0.0001, Number(metersPerPixel) || 1) / 2
    const wMult = getUnitNumberParam(type, 'renderWidthMult') ?? 1
    const hMult = getUnitNumberParam(type, 'renderHeightMult') ?? 1

    return {
      width: unitlayer.BASE_UNIT_W * scale * wMult / pixelScale,
      height: unitlayer.BASE_UNIT_H * scale * hMult / pixelScale,
    }
  }

  /** Масштаб экранных элементов, привязанных к размеру юнита. */
  private getUiScale(): number {
    const metersPerPixel = Math.max(
      0.0001,
      Number(window.ROOM_WORLD.map.metersPerPixel) || 1
    )
    return this.unitScale / metersPerPixel * 2
  }

  /** Цвета игроков, которые выделили юнита; пересчитывается каждый кадр */
  private remoteSelectionColors = new Map<string, string[]>()

  // =============================
  // PUBLIC DRAW ENTRY
  // =============================

  draw(ctx: CanvasRenderingContext2D, w: world) {
    if (window.CLIENT_SETTINGS[CLIENT_SETTING_KEYS.HIDE_UNITS_LAYER]) {
      return
    }

    const cam = w.camera
    const settings = window.CLIENT_SETTINGS
    this.unitScale = settings[CLIENT_SETTING_KEYS.SIZE_UNIT]

    this.drawVision(ctx, w, settings)

    const units = w.units
      .list()
      // Draw from top to bottom so units lower on the map overlap units above them.
      // Generals go last: nothing may cover them.
      .sort((a, b) =>
        Number(a.type === unitType.GENERAL) - Number(b.type === unitType.GENERAL)
        || a.pos.y - b.pos.y
      )

    if (settings[CLIENT_SETTING_KEYS.SHOW_UNIT_COMMANDS]) {
      const onlySelected =
        settings[CLIENT_SETTING_KEYS.SHOW_UNIT_COMMANDS_ONLY_SELECTED]
      for (const unit of units) {
        if (onlySelected && !unit.isSelected()) continue
        debugPerformance('drawCommands', () => {
          ctx.save()
          this.drawCommands(ctx, cam, unit, settings)
          ctx.restore()
          ctx.closePath()
        })
      }
    }

    this.remoteSelectionColors.clear()
    for (const { name, unitIds } of w.selections.list()) {
      for (const id of unitIds) {
        const colors = this.remoteSelectionColors.get(id)
        if (colors) colors.push(getPlayerColor(name))
        else this.remoteSelectionColors.set(id, [getPlayerColor(name)])
      }
    }

    const animatedAttacks = settings[CLIENT_SETTING_KEYS.SHOW_ATTACK_ANIMATION]
    if (!animatedAttacks) {
      debugPerformance('drawAttackMarkers', () => {
        const frame = this.drawAttacks(this.attackMarkers, ctx, w, units, settings)
        if (frame) this.attackMarkers.flush(frame)
      })
    }

    for (const unit of units) {
      this.drawUnit(ctx, cam, unit, w.map.metersPerPixel, settings)
    }

    // Shots go above the units, otherwise hits and flashes hide under the counters.
    if (animatedAttacks) {
      debugPerformance('drawAttackEffects', () => {
        this.drawAttacks(this.attackEffects, ctx, w, units, settings)
      })
    }
    this.attackEffects.prune()
  }

  // =============================
  // VISION
  // =============================

  private drawVision(
    ctx: CanvasRenderingContext2D,
    w: world,
    settings: typeof window.CLIENT_SETTINGS
  ) {
    if (
      settings[CLIENT_SETTING_KEYS.SHOW_UNIT_VISION]
    ) {
      debugPerformance('drawUnitVision', () => {
        drawUnitVision(ctx, w, settings)
      })
    }
  }

  // =============================
  // UNIT DRAW
  // =============================

  private drawUnit(
    ctx: CanvasRenderingContext2D,
    cam: world['camera'],
    unit: BaseUnit,
    metersPerPixel: number,
    settings: typeof window.CLIENT_SETTINGS
  ) {
    debugPerformance('drawUnit', () => {
      const unitOpacity = unit.alive
        ? settings[CLIENT_SETTING_KEYS.OPACITY_UNIT] ?? 1
        : 0.3

      const p = cam.worldToScreen(unit.pos)
      const futureP = unit.futurePos ? cam.worldToScreen(unit.futurePos) : null

      const size = unitlayer.getWorldSize(
        unit.type,
        metersPerPixel,
        this.unitScale
      )
      const wUnit = size.width * cam.zoom
      const hUnit = size.height * cam.zoom

      // Выбранный юнит сохраняет подробности на любом масштабе.
      const showDetails =
        cam.zoom >= getUnitRenderDetailMinZoom(metersPerPixel) || unit.isSelected()

      // Запас покрывает подписи и модификаторы над юнитом и полосы HP под ним.
      const cullMargin =
        Math.max(wUnit, hUnit) +
        (showDetails
          ? unitlayer.LABELS_SCREEN_MARGIN * cam.zoom * this.getUiScale()
          : 0)
      const visible =
        isScreenPointVisible(p.x, p.y, cam, cullMargin) ||
        (futureP != null && isScreenPointVisible(futureP.x, futureP.y, cam, cullMargin))
      if (!visible) return

      const futureAngle = futureP ? getPlannedAngle(unit) : unit.angle

      const { r, g, b } = getTeamColor(unit.team)
      ctx.fillStyle = `rgba(${r},${g},${b},${unitOpacity})`

      const isSelectedHere = unit.isSelected() && !unit.isFutureSelected()
      const isFutureSelectedHere = unit.isSelected() && unit.isFutureSelected()
      const isOutlined = isSelectedHere || this.remoteSelectionColors.has(unit.id)
      debugPerformance('drawUnitBody', () => {
        ctx.save()
        this.drawUnitBody(ctx, cam, unit, p, wUnit, hUnit, unitOpacity, unit.angle, !isOutlined)
        ctx.restore()
        ctx.closePath()
      })
      // Обводки не перекрываются: каждая следующая снаружи предыдущей.
      this.remoteSelectionColors.get(unit.id)?.forEach((color, index) => {
        ctx.save()
        this.drawSelection(ctx, cam, unit, p, wUnit, hUnit, unit.angle, color, index + (isSelectedHere ? 1 : 0))
        ctx.restore()
        ctx.closePath()
      })
      if (isSelectedHere) {
        debugPerformance('drawSelection', () => {
          ctx.save()
          this.drawSelection(ctx, cam, unit, p, wUnit, hUnit, unit.angle)
          ctx.restore()
          ctx.closePath()
        })
      }
      if (unit.type === unitType.GENERAL) {
        this.drawGeneralBadge(ctx, cam, unit, p, wUnit, hUnit, unitOpacity, unit.angle)
      }
      if (futureP) {
        debugPerformance('drawFutureUnitBody', () => {
          ctx.save()
          this.drawUnitBody(ctx, cam, unit, futureP, wUnit, hUnit, unitOpacity * 0.5, futureAngle, !isFutureSelectedHere)
          ctx.restore()
          ctx.closePath()
        })
        if (isFutureSelectedHere) {
          debugPerformance('drawSelection', () => {
            ctx.save()
            this.drawSelection(ctx, cam, unit, futureP, wUnit, hUnit, futureAngle)
            ctx.restore()
            ctx.closePath()
          })
        }
        if (unit.type === unitType.GENERAL) {
          this.drawGeneralBadge(ctx, cam, unit, futureP, wUnit, hUnit, unitOpacity * 0.5, futureAngle)
        }
      }

      const showHpAmmo =
        showDetails &&
        settings[CLIENT_SETTING_KEYS.SHOW_HP_UNIT_ON_MAP] &&
        unit.hp != null
      const showModifiers =
        showDetails &&
        settings[CLIENT_SETTING_KEYS.SHOW_UNIT_MODIFICATORS]
      const showLabel =
        showDetails &&
        settings[CLIENT_SETTING_KEYS.SHOW_UNIT_LABELS] &&
        Boolean(unit.label)
      const hpLostLabel = showDetails
        ? formatHpLostShort(unit.getDisplayedHpLost5min())
        : null

      if (showHpAmmo || showModifiers || showLabel || hpLostLabel) {
        ctx.save()

        if (showHpAmmo) {
          debugPerformance('drawHpAmmo', () => {
            this.drawHpAmmo(ctx, cam, unit, p, wUnit, hUnit, settings)
          })
        }
        if (showModifiers) {
          debugPerformance('drawModifiers', () => {
            this.drawModifiers(ctx, cam, unit, p, wUnit, hUnit, settings)
          })
        }
        if (showLabel) {
          debugPerformance('drawLabel', () => {
            this.drawLabel(ctx, cam, unit, p, wUnit, hUnit, settings)
          })
        }
        if (hpLostLabel) {
          debugPerformance('drawHpLost', () => {
            this.drawHpLost(ctx, cam, p, wUnit, hUnit, hpLostLabel, showLabel, showModifiers)
          })
        }

        ctx.restore()
      }
    })
  }

  // =============================
  // BODY / TEXTURE
  // =============================

  private drawUnitBody(
    ctx: CanvasRenderingContext2D,
    cam: world['camera'],
    unit: BaseUnit,
    p: vec2,
    w: number,
    h: number,
    opacity: number,
    angle: number,
    /** Off under a selection outline: the gold would drown its color. */
    generalGlow: boolean
  ) {
    ctx.globalAlpha = opacity

    ctx.translate(p.x, p.y)
    ctx.rotate(angle)
    ctx.translate(-w / 2, -h / 2)

    const strokeScale = cam.zoom * this.getUiScale()
    ctx.strokeStyle = 'black'
    ctx.lineWidth = Math.max(1, strokeScale)
    if (unit.hypothetical) {
      ctx.setLineDash([
        Math.max(3, 4 * strokeScale),
        Math.max(2, 3 * strokeScale),
      ])
    } else {
      ctx.setLineDash([])
    }
    ctx.lineDashOffset = 0

    if (unit.type === unitType.MESSENGER) {
      const radius = Math.min(w, h) / 1.5
      ctx.beginPath()
      ctx.arc(w / 2, h / 2, radius, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    } else {
      if (unit.type === unitType.GENERAL && generalGlow) {
        ctx.save()
        ctx.shadowColor = GENERAL_FRAME_COLOR
        ctx.shadowBlur = Math.max(10, 12 * strokeScale)
        ctx.setLineDash([])
        ctx.strokeStyle = GENERAL_FRAME_COLOR
        ctx.lineWidth = Math.max(2, 2 * strokeScale)
        // One pass of the glow is too faint. Only the edge is painted, so the body keeps its opacity.
        ctx.strokeRect(0, 0, w, h)
        ctx.strokeRect(0, 0, w, h)
        ctx.restore()
      }
      ctx.fillRect(0, 0, w, h)

      const texture = unit.type ? getUnitTexture(unit.type) : null
      if (texture && texture.complete && texture.naturalWidth !== 0) {
        ctx.drawImage(texture, 0, 0, w, h)
      } else {
        const icon = getUnitStringParam(unit.type, 'renderIcon')
        if (icon) {
          ctx.save()
          ctx.fillStyle = 'rgba(255,255,255,0.92)'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          const fontSize = Math.max(8, Math.min(w, h) * 0.75)
          ctx.font = `600 ${fontSize}px system-ui`
          ctx.fillText(icon, w / 2, h / 2 + fontSize * 0.03)
          ctx.restore()
        }
      }

      if (unit.type === unitType.GENERAL) {
        // Inside the counter, so it does not mix with selection outlines around it.
        // Never thinner than 2px to stay visible when zoomed out, but the team color must remain.
        const frame = Math.min(Math.max(2, 2 * strokeScale), Math.min(w, h) / 4)
        ctx.save()
        ctx.setLineDash([])
        ctx.strokeStyle = GENERAL_FRAME_COLOR
        ctx.lineWidth = frame
        ctx.strokeRect(frame / 2, frame / 2, w - frame, h - frame)
        ctx.restore()
      }

      ctx.strokeRect(0, 0, w, h)
    }

    ctx.globalAlpha = 1
  }

  /**
   * Star on the corner of the counter; keeps a readable size when zoomed out.
   * Drawn after the selection outline, which would cross it otherwise.
   */
  private drawGeneralBadge(
    ctx: CanvasRenderingContext2D,
    cam: world['camera'],
    unit: BaseUnit,
    p: vec2,
    w: number,
    h: number,
    opacity: number,
    angle: number
  ) {
    const radius = Math.max(7, 6 * cam.zoom * this.getUiScale())
    ctx.save()
    ctx.globalAlpha = opacity
    ctx.translate(p.x, p.y)
    ctx.rotate(angle)
    ctx.translate(-w / 2, -h / 2)
    // The origin is the corner of the counter; the star itself stays upright.
    ctx.rotate(-angle)
    ctx.setLineDash([])
    ctx.lineWidth = Math.max(1, radius * 0.12)
    ctx.strokeStyle = 'black'
    ctx.fillStyle = GENERAL_FRAME_COLOR
    ctx.beginPath()
    ctx.arc(0, 0, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    // Contrast shade: the regular one is too pale on gold.
    const { r: red, g: green, b: blue } = getTeamColor(unit.team, true)
    ctx.fillStyle = `rgb(${red},${green},${blue})`
    ctx.beginPath()
    for (let i = 0; i < 10; i += 1) {
      const r = radius * (i % 2 === 0 ? 0.78 : 0.32)
      const a = -Math.PI / 2 + i * Math.PI / 5
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r)
    }
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  // =============================
  // COMMANDS
  // =============================

  private drawCommands(
    ctx: CanvasRenderingContext2D,
    cam: world['camera'],
    unit: BaseUnit,
    settings: typeof window.CLIENT_SETTINGS
  ) {
    if (!settings[CLIENT_SETTING_KEYS.SHOW_UNIT_COMMANDS]) return
    if (
      settings[CLIENT_SETTING_KEYS.SHOW_UNIT_COMMANDS_ONLY_SELECTED]
      && !unit.isSelected()
    ) {
      return
    }

    const commands = unit.getCommands()
    if (!commands.length) return

    ctx.globalAlpha = settings[CLIENT_SETTING_KEYS.OPACITY_COMMANDS] ?? 0.8
    const { r, g, b } = getTeamColor(unit.team)
    const color = `rgba(${r},${g},${b},1)`

    let from = unit.pos
    let hasPendingMovePath = false

    const flushMovePath = () => {
      if (!hasPendingMovePath) return

      debugPerformance('drawMoveLine', () => {
        ctx.save()
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.strokeStyle = color
        ctx.lineWidth = 6 * cam.zoom
        ctx.setLineDash([6 * cam.zoom, 6 * cam.zoom])
        ctx.lineDashOffset = -(performance.now() * cam.zoom * 0.01)
        ctx.stroke()
        ctx.restore()
      })

      hasPendingMovePath = false
    }

    for (const cmd of commands) {
      if (cmd.type !== UnitCommandTypes.Move) {
        flushMovePath()
      }
      
      switch (cmd.type) {
        case UnitCommandTypes.Move: {
          const state = cmd.getState().state as MoveCommandState
          const a = cam.worldToScreen(from)
          const b = cam.worldToScreen(state.target)
          if (!hasPendingMovePath) {
            ctx.beginPath()
            ctx.moveTo(a.x, a.y)
            hasPendingMovePath = true
          }
          ctx.lineTo(b.x, b.y)

          from = state.target
          break
        }
      }
    }
    flushMovePath()

    ctx.globalAlpha = 1
  }

  // =============================
  // ATTACKS
  // =============================

  /** Returns null when attacks are hidden. */
  private drawAttacks(
    painter: AttackPainter,
    ctx: CanvasRenderingContext2D,
    w: world,
    units: BaseUnit[],
    settings: typeof window.CLIENT_SETTINGS
  ): AttackEffectsFrame | null {
    if (!settings[CLIENT_SETTING_KEYS.SHOW_UNIT_COMMANDS]) return null

    const frame: AttackEffectsFrame = {
      ctx,
      cam: w.camera,
      uiScale: w.camera.zoom * this.getUiScale(),
      opacity: settings[CLIENT_SETTING_KEYS.OPACITY_COMMANDS] ?? 0.8,
      inverted: Boolean(settings[CLIENT_SETTING_KEYS.DARK_THEME]),
    }
    const onlySelected = settings[CLIENT_SETTING_KEYS.SHOW_UNIT_COMMANDS_ONLY_SELECTED]

    this.drawObservedAttacks(painter, frame, w)
    for (const unit of units) {
      if (onlySelected && !unit.isSelected()) continue
      this.drawUnitAttacks(painter, frame, w, unit)
    }
    return frame
  }

  private drawUnitAttacks(painter: AttackPainter, frame: AttackEffectsFrame, w: world, unit: BaseUnit) {
    // The order stays, but a suppressed unit does not shoot.
    if (isSuppressionShown(unit)) return

    const color = getTeamColor(unit.team)

    for (const cmd of unit.getCommands()) {
      if (cmd.type !== UnitCommandTypes.Attack) continue
      const command = cmd as AttackCommand
      const state: AttackCommandState = command.getState().state

      const point = state.inaccuracyPoint
      const inaccuracyAbility = point ? getInaccuracyAbility(state.abilities) : null
      if (point && inaccuracyAbility) {
        const radiusMeters =
          computeInaccuracyRadius(unit, point)
          * (state.radiusModifier ?? 1)
          * inaccuracyAbility.radiusMult
        painter.drawBombardment(frame, {
          key: `${unit.id}:${point.x}:${point.y}`,
          from: unit.pos,
          center: point,
          radius: radiusMeters / w.map.metersPerPixel,
          color,
          intensity: damageToIntensity(estimateAttackDamage(unit, state, point)),
        })
        continue
      }

      const targets = command.getPriorityTargets(unit)
      for (const target of targets) {
        painter.drawGunfire(frame, {
          key: `${unit.id}:${target.id}`,
          from: unit.pos,
          to: target.pos,
          color,
          intensity: damageToIntensity(
            estimateAttackDamage(unit, state, target.pos, targets.length)
          ),
          muzzle: true,
          impact: true,
        })
      }

      const observedPoint = state.directViewTargetPoint
      if (targets.length === 0 && observedPoint) {
        painter.drawGunfire(frame, {
          key: `${unit.id}:direct-view`,
          from: unit.pos,
          to: observedPoint,
          color,
          intensity: damageToIntensity(estimateAttackDamage(unit, state, observedPoint)),
          muzzle: true,
          impact: false,
        })
      }
    }
  }

  /** Enemy fire as the player's generals make it out: approximate for hidden shooters. */
  private drawObservedAttacks(painter: AttackPainter, frame: AttackEffectsFrame, w: world) {
    const objects: DirectViewObjectState[] = w.directViewObjects.value
    objects.forEach((object, index) => {
      const color = getTeamColor(object.team)
      const intensity = object.data.intensity ?? DEFAULT_OBSERVED_INTENSITY

      if (object.type === 'attack_line') {
        painter.drawGunfire(frame, {
          // Endpoints move every tick, so they cannot identify the line.
          key: `observed-line:${object.data.id ?? index}`,
          from: object.data.from,
          to: object.data.to,
          color,
          intensity,
          muzzle: object.data.muzzle ?? false,
          impact: object.data.impact ?? false,
        })
      } else if (object.type === 'inaccuracy') {
        const { point, radiusMeters } = object.data
        painter.drawBombardment(frame, {
          key: `observed-area:${point.x}:${point.y}`,
          from: null,
          center: point,
          radius: radiusMeters / w.map.metersPerPixel,
          color,
          intensity,
        })
      }
    })
  }

  // =============================
  // UI PARTS (HP / LABELS / ICONS)
  // =============================

  private drawHpAmmo(
    ctx: CanvasRenderingContext2D,
    cam: world['camera'],
    unit: BaseUnit,
    p: { x: number; y: number },
    w: number,
    h: number,
    settings: typeof window.CLIENT_SETTINGS
  ) {
    if (
      !settings[CLIENT_SETTING_KEYS.SHOW_HP_UNIT_ON_MAP] ||
      unit.hp == null
    )
      return

    const hpRatio = unit.hp / unit.stats.maxHp
    const uiScale = this.getUiScale()
    const barH = 4 * cam.zoom * uiScale
    const y = p.y + h / 2 + 2 * cam.zoom * uiScale
    const lostRatio = Math.max(0, unit.getDisplayedHpLost5min() / unit.stats.maxHp)

    ctx.fillStyle = 'rgba(0,0,0,0.6)'
    ctx.fillRect(p.x - w / 2, y, w, barH)

    if (lostRatio > 0) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.45)'
      ctx.fillRect(p.x - w / 2, y, w * Math.min(1, hpRatio + lostRatio), barH)
    }

    ctx.fillStyle = hpGradientColor(hpRatio)
    ctx.fillRect(p.x - w / 2, y, w * hpRatio, barH)

    let nextBarY = y + barH
    if (window.ROOM_SETTINGS[ROOM_SETTING_KEYS.LIMITED_AMMO]) {
      const ammoY = nextBarY
      const ammoRatio = unit.ammo / unit.stats.ammoMax


      ctx.fillStyle = 'rgba(0,0,0,0.6)'
      ctx.fillRect(p.x - w / 2, ammoY, w, barH)

      ctx.fillStyle = 'rgb(255,106,0)'
      ctx.fillRect(p.x - w / 2, ammoY, w * ammoRatio, barH)
      nextBarY += barH
    }

    if (isUnitFatigueShown(unit)) {
      const fatigueY = nextBarY
      const fatigueRatio = Math.max(0, Math.min(1, unit.fatigue / getFatigueConfig().max))

      ctx.fillStyle = 'rgba(0,0,0,0.6)'
      ctx.fillRect(p.x - w / 2, fatigueY, w, barH)

      ctx.fillStyle = '#ef4444'
      ctx.fillRect(p.x - w / 2, fatigueY, w * fatigueRatio, barH)
    }
  }

  private drawModifiers(
    ctx: CanvasRenderingContext2D,
    cam: world['camera'],
    unit: BaseUnit,
    p: { x: number; y: number },
    w: number,
    h: number,
    settings: typeof window.CLIENT_SETTINGS
  ) {
    if (!settings[CLIENT_SETTING_KEYS.SHOW_UNIT_MODIFICATORS]) return

    const states: string[] = unit.envState

    let icons: string[] = [];

    if (unit.morale != 0) {
      const moraleSign = unit.morale > 0 ? '+' : '';
      icons.push(` ${moraleSign}${unit.morale} `)
    }

    if (unit.autoAttack) {
      icons.push(AUTO_ATTACK_ICON)
    }

    if (unit.directView) {
      icons.push(unit.isDirectChain ? DIRECT_VIEW_CHAIN_ICON : DIRECT_VIEW_ICON)
    }

    if (unit.isRetreat) {
      icons.push(RETREAT_ICON)
    }

    if (isSuppressionShown(unit)) {
      icons.push(SUPPRESSION_ICON)
    }

    const formationIcon = getFormationIcon(unit.getFormation())
    if (formationIcon) {
      icons.push(formationIcon)
    }

    const envIcons = states
      .map(s => getEnvironmentIcon(s))
      .filter(Boolean)

    icons = [...icons, ...envIcons];

    if (!icons.length) return

    const uiScale = this.getUiScale()
    const row = layoutIconRow(ctx, icons, 14 * cam.zoom * uiScale)
    const bgW = row.width + 12 * cam.zoom * uiScale
    const bgH = 20 * cam.zoom * uiScale
    const y = p.y - h / 2 - bgH - 25 * cam.zoom * uiScale

    ctx.fillStyle = 'rgba(0,0,0,0.5)'
    ctx.fillRect(
      p.x - bgW / 2,
      y,
      bgW,
      bgH
    )

    drawIconRow(ctx, row, p.x, y + bgH / 2)
  }

  private drawHpLost(
    ctx: CanvasRenderingContext2D,
    cam: world['camera'],
    p: { x: number; y: number },
    _w: number,
    h: number,
    text: string,
    showLabel: boolean,
    showModifiers: boolean,
  ) {
    const uiScale = this.getUiScale()
    const s = cam.zoom * uiScale
    ctx.font = `${11 * s}px system-ui`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'

    const metrics = ctx.measureText(text)
    const bgW = metrics.width + 8 * s
    const bgH = 16 * s
    let stackTop = p.y - h / 2
    if (showModifiers) stackTop -= 45 * s
    else if (showLabel) stackTop -= 24 * s
    else stackTop -= 6 * s
    const y = stackTop - 4 * s - bgH

    ctx.fillStyle = 'rgba(127, 29, 29, 0.72)'
    ctx.fillRect(p.x - bgW / 2, y, bgW, bgH)
    ctx.fillStyle = '#fecaca'
    ctx.fillText(text, p.x, y + bgH / 2)
  }

  private drawLabel(
    ctx: CanvasRenderingContext2D,
    cam: world['camera'],
    unit: BaseUnit,
    p: { x: number; y: number },
    w: number,
    h: number,
    settings: typeof window.CLIENT_SETTINGS
  ) {
    if (!settings[CLIENT_SETTING_KEYS.SHOW_UNIT_LABELS] || !unit.label) return

    let text = unit.label
    if (settings[CLIENT_SETTING_KEYS.SHOW_UNIT_LABEL_TYPE]) {
      text += ` (${this.unitTypesLabel.get(unit.type)!})`
    }

    const uiScale = this.getUiScale()
    ctx.font = `${12 * cam.zoom * uiScale}px system-ui`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'

    const metrics = ctx.measureText(text)
    const bgW = metrics.width + 12 * cam.zoom * uiScale
    const bgH = 18 * cam.zoom * uiScale
    const y = p.y - h / 2 - bgH - 6 * cam.zoom * uiScale

    ctx.fillStyle = unit.isSelected() && !unit.isFutureSelected()
      ? 'rgba(74,222,128,0.55)'
      : 'rgba(0,0,0,0.55)'

    debugPerformance('fillRect', () => {
      ctx.fillRect(
        p.x - bgW / 2,
        y,
        bgW,
        bgH
      )
    })

    ctx.fillStyle = 'white'
    debugPerformance('fillText', () => {
      ctx.fillText(text, p.x, y + bgH / 2)
    })
  }

  private drawSelection(
    ctx: CanvasRenderingContext2D,
    cam: world['camera'],
    unit: BaseUnit,
    p: { x: number; y: number },
    w: number,
    h: number,
    angle: number,
    color: string = OWN_PLAYER_COLOR,
    ring = 0
  ) {
    // The general stays noticeable when zoomed out, so its outline must too.
    const minScale = unit.type === unitType.GENERAL ? 0.7 : 0
    const scale = Math.max(minScale, cam.zoom * this.getUiScale())
    const pad = (2 + ring * 3) * scale

    ctx.strokeStyle = color
    ctx.lineWidth = 3 * scale
    ctx.setLineDash([])
    ctx.lineDashOffset = 0

    ctx.translate(p.x, p.y)
    ctx.rotate(angle)
    ctx.translate(-w / 2, -h / 2)

    if (unit.type === unitType.MESSENGER) {
      const radius = Math.min(w, h) / 1.5 + pad

      ctx.beginPath()
      ctx.arc(w / 2, h / 2, radius, 0, Math.PI * 2)
      ctx.stroke()
    } else {
      ctx.strokeRect(-pad, -pad, w + pad * 2, h + pad * 2)
    }
  }
}
