import { readContactScriptState, type ContactScriptState } from "@/engine/units/contactScripts/types.ts";
import {
  type commandstate,
  type FormationType,
  type unitstate,
  type unitTeam,
  unitType,
  type uuid
} from './types'
import {
  createUnitTriggers,
  readUnitTriggerStates,
  type BaseTrigger,
  type UnitTriggerState,
  UnitTriggerTypes,
} from "@/engine/units/triggers";
import type {MoveFrame, vec2} from "@/engine/types.ts";
import {getEnvStatMultiplier} from '@/engine/units/modifiers/UnitEnvModifiers.ts'
import {interpolateMoveFrames} from "@/engine/util.ts";
import {getFormationMultipliers} from "@/engine/units/modifiers/UnitFormationModifiers.ts";
import {createUnitCommand} from "@/engine/units/commands";
import type {BaseCommand} from "@/engine/units/commands/baseCommand.ts";
import {clamp, cloneVec2} from "@/engine/math.ts";
import {type ChatMessage} from "@/engine/types/chatMessage.ts";
import {Team} from "@/enums/teamKeys.ts";
import {
  getAbilityMultipliers,
  type UnitAbilityType
} from "@/engine/units/modifiers/UnitAbilityModifiers.ts";
import {UnitCommandTypes} from "@/engine/units/enums/UnitCommandTypes.ts";
import {translate} from '@/i18n'
import {getTimeMultipliers} from "@/engine/units/modifiers/UnitTimeModifiers.ts";
import {ROOM_SETTING_KEYS} from "@/enums/roomSettingsKeys.ts";
import {RoomGameStage} from "@/enums/roomStage.ts";
import {RetreatCommand} from "@/engine/units/commands/retreatCommand.ts";
import type {MoveCommandState} from './commands/moveCommand';
import type {TimeOfDay} from "@/engine/resourcePack/timeOfDay.ts";
import {type Weather} from "@/engine/resourcePack/weather.ts";
import {getWeatherMultipliers} from "@/engine/units/modifiers/UnitWeatherModifiers.ts";
import {getUnitFormationTypes, getUnitNumberParam} from "@/engine/resourcePack/units.ts";
import {
  type EnvironmentStateId,
  getEnvironmentForcedFormation,
  getEnvironmentMoraleCheckMod
} from "@/engine/resourcePack/environment.ts";
import {getMoraleCheckConfig, type MoraleOutcomeId} from "@/engine/resourcePack/moraleCheck.ts";
import { canPlayerMutateUnit, isHypotheticalOpponentUnit, isPlanningPositionOccupiedByUnit, isPlanningTeamSpawnPointAllowed, isPointInsideActiveZone } from '@/game/planningSpawns'
import { hasEngineAuthority } from '@/engine/authority.ts'
import { isAdminOrSpectatorTeam } from '@/game/roomGuards.ts'
import { hasFormationTag } from '@/engine/resourcePack/formations'
import { fatigueDamageMultiplier, fatigueSpeedMultiplier } from '@/engine/units/fatigue'
import {
  type UnitHpHistorySample,
  HP_LOSS_WINDOW_SECONDS,
  anchorUnitHpHistory,
  hpLostOverSeconds,
  normalizeHpHistory,
  offsetUnitHpHistory,
  readReportedHpLost5min,
  recordUnitHpHistory,
  worldTimeToMs,
} from '@/engine/units/hpHistory.ts'

const REMOTE_MOVE_INTERPOLATION_STEP_MS = 24


export type StatKey = 'damage' | 'takeDamageMod' | 'speed' | 'attackRange' | 'visionRange'

export interface StatModifierInfo {
  totalMultiplier: number
  percent: number
  sources: {
    type: 'env' | 'formation' | 'ability' | 'time' | 'weather' | 'formationMove' | 'fatigue',
    state:
      | EnvironmentStateId
      | FormationType
      | UnitAbilityType
      | TimeOfDay
      | Weather
      | 'damage'
      | 'speed'
      | 'minimal_speed_column_or_formation'
      | 'waiting_for_lagging_in_column'
      | 'catching_up_with_column',
    multiplier: number
  }[]
}

export interface UnitStats {
  maxHp: number
  damage: number,
  speed: number
  takeDamageMod: number
  attackRange: number
  visionRange: number
  ammoMax: number
}

export interface MessageLinked {
  id: uuid
  time: string
}

export abstract class BaseUnit {
  static readonly COLLISION_RANGE_METERS = 50;

  id: uuid
  abstract type: unitType

  team: unitTeam
  pos: vec2
  autoAttack: boolean = false
  futurePos: vec2 | null = null
  label = ''
  roomMapUserId: number = 0
  seenRoomUserIds: number[] = []

  isRetreatState: boolean = false
  isSuppressed: boolean = false
  angle: number = 0

  selected = false
  previewSelected = false // временное (рамка)
  futureSelected = false
  previewFutureSelected = false

  isDirty = false

  hp: number
  hpHistory: UnitHpHistorySample[]
  hpLost5min: number | null
  ammo: number
  fatigue: number
  hasInWater: boolean

  morale: number

  abstract stats: UnitStats
  abstract abilities: UnitAbilityType[]
  public activeAbilityType: UnitAbilityType | null = null

  envState: EnvironmentStateId[] = []
  manualEnvironment: EnvironmentStateId | null = null
  private formationMoveMinSpeed: number | null = null
  private columnLagSpeedMultiplier: number = 1

  protected dirtyMoveStartAt = 0;
  protected lastDirtyMoveAt = 0

  protected remoteMoveFrames: MoveFrame[] = []
  protected remoteMoveFrameStart = 0;
  /** Юнита тащит другой игрок: позицию ведёт world.drags */
  isRemotelyDragged = false

  protected commands: commandstate[] = []

  protected formation: FormationType;

  protected messagesLinked: MessageLinked[] = []
  protected triggers: BaseTrigger[] = []
  private pendingAttackDamage: {
    hpBefore: number
    hpAfter: number
    attackerIds: uuid[]
  } | null = null

  lastSelected: number = 0;

  public directView: boolean = false;
  public isDirectChain: boolean = false;
  public hypothetical: boolean = false;
  public scripted: boolean = false;
  public contactScript: ContactScriptState | null = null;

  constructor(s: unitstate) {
    this.id = s.id
    this.team = s.team
    this.pos = cloneVec2(s.pos);
    this.hasInWater = s.hasInWater ?? false
    this.fatigue = s.fatigue ?? 0
    this.autoAttack = s.autoAttack ?? false

    this.angle = s.angle ?? 0
    this.isRetreatState = s.isRetreatState ?? false
    this.isSuppressed = s.isSuppressed ?? false
    this.roomMapUserId = s.roomMapUserId ?? 0
    this.seenRoomUserIds = s.seenRoomUserIds ?? []

    this.label = s.label ?? translate(`unit.${s.type}`)
    this.hp = 0;
    this.hpHistory = normalizeHpHistory(s.hpHistory)
    this.hpLost5min = s.hpLost5min == null ? null : readReportedHpLost5min(s.hpLost5min)
    this.ammo = 0;
    this.morale = s.morale ?? 0;
    this.setCommands(s.commands?.map(c => createUnitCommand(c)) ?? []);

    this.formation = s.formation ?? 'default';
    this.activeAbilityType = s.activeAbilityType ?? null;

    this.envState = s.envState ?? [];
    this.manualEnvironment = (s.manualEnvironment as EnvironmentStateId | null | undefined) ?? null
    this.messagesLinked = s.messagesLinked ?? [];
    this.triggers = createUnitTriggers(readUnitTriggerStates(s))
    this.directView = s.directView ?? false
    this.isDirectChain = s.isDirectChain ?? false
    this.hypothetical = s.hypothetical === true
    this.scripted = s.scripted === true
    this.contactScript = readContactScriptState(s.contactScript)
    this.refreshAngleFromCommands();
  }

  move(to: vec2) {
    // A player's direct-view units are moved by the server's word, not
    // locally. A client that runs the board itself dead-reckons them instead.
    if (this.directView && !hasEngineAuthority()) {
      return;
    }
    if (window.ROOM_WORLD.stage === RoomGameStage.END) return

    const next = {
      x: clamp(to.x, 0, window.ROOM_WORLD.map.width),
      y: clamp(to.y, 0, window.ROOM_WORLD.map.height),
    }
    // The turn loop moves every unit on an authoritative board, including the
    // other side. A person at a player screen may only drag their own force
    // and the opponent markers they placed.
    if (!hasEngineAuthority() && !canPlayerMutateUnit(this)) return
    if (!isPointInsideActiveZone(next)) return
    if (!isHypotheticalOpponentUnit(this) && !isPlanningTeamSpawnPointAllowed(this.team, next)) return
    if (window.ROOM_WORLD.stage === RoomGameStage.PLANNING) {
      const ignoreUnitIds = window.ROOM_WORLD.units
        .getSelected()
        .filter((unit) => canPlayerMutateUnit(unit))
        .map((unit) => unit.id)
      if (!ignoreUnitIds.includes(this.id)) ignoreUnitIds.push(this.id)
      if (isPlanningPositionOccupiedByUnit(next, { ignoreUnitIds, movingType: this.type })) return
    }

    this.pos = next;

    const now = performance.now()
    if (!this.isDirty) {
      this.dirtyMoveStartAt = now;
      window.ROOM_WORLD.units.addUnitDirty(this.id);
      this.isDirty = true;
    } else {
      if (now - this.lastDirtyMoveAt >= 50) {
        this.lastDirtyMoveAt = now;
        window.ROOM_WORLD.units.addDirtyMove(this.id, {
          t: now - this.dirtyMoveStartAt,
          pos: { ...to },
        } as MoveFrame)
      }
    }
  }

  public setDirty() {
    window.ROOM_WORLD.units.addUnitDirty(this.id);
  }

  public isSelected(): boolean {
    return this.selected || this.previewSelected || this.isFutureSelected();
  }

  public isFutureSelected(): boolean {
    if (window.ROOM_WORLD.stage !== RoomGameStage.WAR) return false;
    return this.futureSelected || this.previewFutureSelected;
  }

  /** вызывается ПОСЛЕ super() в наследнике */
  protected initStats(s: unitstate) {
    this.hp = clamp(s.hp ?? this.stats.maxHp, 0, this.stats.maxHp)
    this.ammo = clamp(s.ammo ?? this.stats.ammoMax, 0, this.stats.ammoMax)
  }

  takeDamage(amount: number, attacker: BaseUnit | null = null): number {
    const hpBefore = this.hp
    const afterMod = amount * this.takeDamageMod
    this.hp -= afterMod;
    if (this.hp <= 0) {
      this.hp = 0
    }
    if (attacker && attacker.id !== this.id && this.hp < hpBefore) {
      const pending = this.pendingAttackDamage
      this.pendingAttackDamage = {
        hpBefore: pending?.hpBefore ?? hpBefore,
        hpAfter: this.hp,
        attackerIds: pending?.attackerIds.includes(attacker.id)
          ? pending.attackerIds
          : [...(pending?.attackerIds ?? []), attacker.id],
      }
    }
    this.setDirty()
    return afterMod
  }

  consumeAttackDamage() {
    const pending = this.pendingAttackDamage
    this.pendingAttackDamage = null
    return pending
      ? {
          ...pending,
          attackerIds: [...pending.attackerIds],
        }
      : null
  }

  hasPendingAttackDamage(): boolean {
    return this.pendingAttackDamage != null
  }

  /**
   * Auto-set Retreat command based on a 2d6 morale/stability check.
   * Called from attack command after damage is applied.
   *
   * Rules (per request):
   * - Roll 2d6 + modifiers, compare vs "morale" as target number.
   * - If failed: Retreat 1–2 turns; big fail: Flee; critical: unit disbands.
   */
  public autoSetRetreatCommandFromAttack() {
    // Only when damage is actually taken
    if (!this.alive) return

    // Don't spam while already retreating
    if (this.isRetreat) return

    const cfg = getMoraleCheckConfig()
    const diceRolls: number[] = []
    for (let i = 0; i < cfg.dice.count; i++) diceRolls.push(this.rollDie(cfg.dice.sides))
    const diceSum = diceRolls.reduce((acc, v) => acc + v, 0)

    const mods: Array<{ key: string; value: number; applied: boolean }> = []

    // Environment morale modifier (from resourcepack).
    const envMoraleCheckMod = getEnvironmentMoraleCheckMod(this.envState)
    mods.push({ key: `fortification`, value: envMoraleCheckMod, applied: envMoraleCheckMod !== 0 })

    mods.push({ key: `morale`, value: this.morale, applied: true })

    // No commander (−2): friendly General within radius
    const commanderRuleEnabled = cfg.commander.radiusMeters > 0
    const hasCommander = !commanderRuleEnabled
      || this.type === unitType.GENERAL
      || this.hasNearbyFriendlyGeneral(cfg.commander.radiusMeters)
    mods.push({
      key: `commander`,
      value: cfg.commander.penalty,
      applied: !hasCommander && cfg.commander.penalty !== 0,
    })

    const maxHp = Number(this.stats.maxHp)
    const hp = Number(this.hp)
    const lossFraction = (Number.isFinite(maxHp) && maxHp > 0 && Number.isFinite(hp))
      ? Math.max(0, Math.min(1, 1 - hp / maxHp))
      : 0

    for (const p of cfg.lossPenalties) {
      const applied = lossFraction > p.lossesMoreThan
      mods.push({ key: p.key, value: p.penalty, applied: applied && p.penalty !== 0 })
    }

    // Unit type morale modifier (from resourcepack).
    const moraleCheckMod = getUnitNumberParam(this.type, 'moraleCheckMod') ?? 0
    mods.push({ key: `unit:${this.type}`, value: moraleCheckMod, applied: moraleCheckMod !== 0 })

    const modifierSum = mods
      .filter(m => m.applied)
      .reduce((acc, m) => acc + m.value, 0)

    const total = diceSum + modifierSum

    let outcome: MoraleOutcomeId = 'pass'
    const thresholds = [...cfg.outcomes].sort((a, b) => b.minTotal - a.minTotal)
    for (const t of thresholds) {
      if (total >= t.minTotal) {
        outcome = t.id
        break
      }
    }

    // ===== LOG (similar style to AttackCommand) =====
    const formula: string[] = []
    formula.push(`${cfg.dice.count}d${cfg.dice.sides}(${diceRolls.join('+')})=${diceSum}`)
    for (const m of mods) {
      if (m.applied && m.value !== 0) {
        const sign = m.value > 0 ? '+' : ''
        formula.push(`${m.key}(${sign}${m.value})`)
      }
    }
    formula.push(`= total(${total})`)

    window.ROOM_WORLD.logs.value.push({
      id: crypto.randomUUID(),
      time: window.ROOM_WORLD.time,
      tokens: [
        { t: 'unit', u: this.id },
        { t: 'i18n', v: `tools.logs.morale_check_from` },
        { t: 'text', v: ' → ' },
        { t: 'i18n', v: `tools.logs.morale_${outcome}` },
        { t: 'text', v: ' (' },
        { t: 'formula', v: formula.join(' + ') },
        { t: 'text', v: ')' },
      ],
      is_new: true,
    })

    // ===== APPLY EFFECT =====
    if (outcome === 'pass') return

    if (outcome === 'disband') {
      // unit disbands
      this.hp = 0
    } else {
      let retreatDuration = cfg.effects.retreatDurationSeconds;
      if (outcome === 'flee') {
        retreatDuration *= cfg.effects.fleeDurationMultiplier;
        this.hp *= cfg.effects.fleeHpMultiplier;
      }

      this.clearCommands()
      const cmd = new RetreatCommand({
        elapsed: 0,
        duration: retreatDuration,
        comment: "AUTO " + translate(`tools.logs.morale_${outcome}`)
      })
      this.setCommands([cmd]);
    }

    this.setDirty()
    window.ROOM_WORLD.events.emit('changed', { reason: 'unit' })
  }

  private rollDie(sides: number): number {
    return 1 + Math.floor(Math.random() * sides)
  }

  private hasCommand(type: UnitCommandTypes): boolean {
    return this.commands.some(c => c.type === type)
  }

  /**
   * Whether a general of this unit's own side is close enough to command it.
   * The morale check reads it, and so does anything that wants to know what
   * that check will say before the dice are thrown.
   */
  public hasNearbyFriendlyGeneral(radiusMeters: number): boolean {
    const rPx = radiusMeters / window.ROOM_WORLD.map.metersPerPixel
    const r2 = rPx * rPx
    for (const u of window.ROOM_WORLD.units.list()) {
      if (!u.alive) continue
      if (u.isRetreat) continue
      if (u.team !== this.team) continue
      if (u.type !== unitType.GENERAL) continue
      const dx = u.pos.x - this.pos.x
      const dy = u.pos.y - this.pos.y
      if (dx * dx + dy * dy <= r2) return true
    }
    return false
  }

  toState(): unitstate {
    return {
      id: this.id,
      type: this.type,
      team: this.team,
      pos: cloneVec2(this.pos),
      hasInWater: this.hasInWater,
      fatigue: this.fatigue,
      autoAttack: this.autoAttack,
      periodicBatch: this.periodicBatch,
      roomMapUserId: this.roomMapUserId,
      seenRoomUserIds: this.seenRoomUserIds,

      angle: this.angle,
      isRetreatState: this.isRetreat,
      isSuppressed: this.isSuppressed,

      label: this.label,

      hp: this.hp,
      hpHistory: this.hpHistory.map((sample) => ({ ...sample })),
      hpLost5min: this.hpLost5min ?? undefined,
      ammo: this.ammo,

      morale: this.morale,

      commands: this.commands,

      envState: this.envState,
      manualEnvironment: this.manualEnvironment,

      formation: this.formation,

      messagesLinked: this.messagesLinked,
      triggers: this.getTriggers(),
      aiTriggers: this.getTriggers(),

      directView: this.directView,
      isDirectChain: this.isDirectChain,
      hypothetical: this.hypothetical || undefined,
      scripted: this.scripted || undefined,
      contactScript: this.scripted ? this.contactScript : undefined,

      activeAbilityType: this.activeAbilityType,
    }
  }


  protected getStatMultiplier<K extends StatKey>(
    key: K
  ): number {
    return this.getStatModifierInfo(key).totalMultiplier
  }

  protected getFormationMultiplier(
    key: StatKey,
    formation: FormationType = this.getEffectiveFormation()
  ): number {
    return getFormationMultipliers()[formation]?.[key] ?? 1
  }

  get alive(): boolean {
    return this.hp > 0;
  }

  anchorHpHistory(atMs: number) {
    anchorUnitHpHistory(this, atMs)
  }

  recordHpHistory(atMs: number) {
    recordUnitHpHistory(this, atMs)
  }

  offsetHpHistory(delta: number) {
    offsetUnitHpHistory(this, delta)
  }

  getHpLostOverMinutes(minutes = HP_LOSS_WINDOW_SECONDS / 60, atMs?: number): number {
    if (!Array.isArray(this.hpHistory)) this.hpHistory = []
    const nowMs = atMs ?? worldTimeToMs(window.ROOM_WORLD?.time ?? '')
    return hpLostOverSeconds(this.hpHistory, this.hp, nowMs, minutes * 60)
  }

  getDisplayedHpLost5min(): number {
    if (isAdminOrSpectatorTeam() || hasEngineAuthority()) {
      return this.getHpLostOverMinutes(5)
    }
    return readReportedHpLost5min(this.hpLost5min)
  }

  get takeDamageMod(): number {
    return this.stats.takeDamageMod * this.getStatMultiplier('takeDamageMod')
  }

  get damage(): number {
    return this.stats.damage * this.getStatMultiplier('damage')
  }

  get attackRange(): number {
    return this.stats.attackRange * this.getStatMultiplier('attackRange')
  }

  get visionRange(): number {
    return this.stats.visionRange * this.getStatMultiplier('visionRange')
  }

  get speed(): number {
    return this.stats.speed * this.getStatMultiplier('speed')
  }

  get height(): number {
    return window.ROOM_WORLD.getHeightAt(this.pos);
  }

  public getStatModifierInfo(key: StatKey): StatModifierInfo {
    let total = 1
    const sources: StatModifierInfo['sources'] = []

    for (const state of this.envState) {
      const m = getEnvStatMultiplier(state, key, this.type)
      if (m !== undefined) {
        total *= m
        sources.push({ type: 'env', state, multiplier: m })
      }
    }

    // formation
    const effectiveFormation = this.getEffectiveFormation()
    const formationMultiplier = this.getFormationMultiplier(key, effectiveFormation)
    if (formationMultiplier != 1) {
      const m = formationMultiplier
      total *= m
      sources.push({ type: 'formation', state: effectiveFormation, multiplier: m })
    }

    // ability
    if (this.activeAbilityType) {
      const m = getAbilityMultipliers()[this.activeAbilityType]?.[key]
      if (m && m !== 1) {
        total *= m
        sources.push({ type: 'ability', state: this.activeAbilityType!, multiplier: m })
      }
    }

    // time
    if (window.ROOM_SETTINGS[ROOM_SETTING_KEYS.TIME_MODIFIERS] && getTimeMultipliers()) {
      const timeOfDay = window.ROOM_WORLD.getTimeOfDay()
      const timeMultipliers = getTimeMultipliers()
      const m = timeMultipliers[timeOfDay]?.[key] ?? 1
      if (m && m !== 1) {
        total *= m
        sources.push({ type: 'time', state: timeOfDay, multiplier: m })
      }
    }

    // weather
    if (window.ROOM_SETTINGS[ROOM_SETTING_KEYS.WEATHER_MODIFIERS]) {
      const weather = window.ROOM_WORLD.weather.value
      const weatherMul = getWeatherMultipliers()[weather]?.[key]
      if (weatherMul && weatherMul !== 1) {
        total *= weatherMul
        sources.push({ type: 'weather', state: weather, multiplier: weatherMul })
      }
    }

    if (key === 'speed' && this.formationMoveMinSpeed != null) {
      const computedSpeedWithoutCap = this.stats.speed * total
      if (computedSpeedWithoutCap > 0 && this.formationMoveMinSpeed < computedSpeedWithoutCap) {
        const formationMoveMultiplier = this.formationMoveMinSpeed / computedSpeedWithoutCap
        total *= formationMoveMultiplier
        sources.push({
          type: 'formationMove',
          state: 'minimal_speed_column_or_formation',
          multiplier: formationMoveMultiplier,
        })
      }
    }

    if (key === 'speed' && this.columnLagSpeedMultiplier !== 1) {
      total *= this.columnLagSpeedMultiplier
      sources.push({
        type: 'formationMove',
        state: this.columnLagSpeedMultiplier < 1
          ? 'waiting_for_lagging_in_column'
          : 'catching_up_with_column',
        multiplier: this.columnLagSpeedMultiplier,
      })
    }

    if (window.ROOM_SETTINGS[ROOM_SETTING_KEYS.FATIGUE]) {
      if (key === 'damage') {
        const multiplier = fatigueDamageMultiplier(this.fatigue)
        if (multiplier !== 1) {
          total *= multiplier
          sources.push({ type: 'fatigue', state: 'damage', multiplier })
        }
      }
      if (key === 'speed') {
        const multiplier = fatigueSpeedMultiplier(this.fatigue)
        if (multiplier !== 1) {
          total *= multiplier
          sources.push({ type: 'fatigue', state: 'speed', multiplier })
        }
      }
    }

    return {
      totalMultiplier: total,
      percent: Math.round((total) * 100),
      sources,
    }
  }

  applyRemoteFrames(frames: MoveFrame[]) {
    this.remoteMoveFrames = interpolateMoveFrames(frames, REMOTE_MOVE_INTERPOLATION_STEP_MS);
    this.remoteMoveFrameStart = performance.now();
  }

  appendRemoteFrames(frames: MoveFrame[]) {
    if (!this.remoteMoveFrames.length) {
      this.applyRemoteFrames(frames)
      return
    }

    const incoming = interpolateMoveFrames(frames, REMOTE_MOVE_INTERPOLATION_STEP_MS)
    if (!incoming.length) return

    const lastTime = this.remoteMoveFrames[this.remoteMoveFrames.length - 1]!.t
    const firstTime = incoming[0]!.t
    for (const frame of incoming.slice(1)) {
      this.remoteMoveFrames.push({
        ...frame,
        t: lastTime + frame.t - firstTime,
      })
    }
  }

  /** Юнит повернули, пока он ещё едет: старые кадры не должны вернуть прежний угол. */
  setPendingRemoteAngle(angle: number) {
    for (const frame of this.remoteMoveFrames) frame.angle = angle
  }

  dropRemoteMoveFrames() {
    this.remoteMoveFrames = []
  }

  hasPendingRemoteFrames(): boolean {
    return this.remoteMoveFrames.length > 0
  }

  /**
   * Jumps to the last queued remote frame. Headless clients have no renderer
   * to walk the path, and a dirty flush must not republish the start point.
   */
  settleRemoteMoveFrames(): boolean {
    if (!this.remoteMoveFrames.length) {
      return false
    }

    const last = this.remoteMoveFrames[this.remoteMoveFrames.length - 1]!
    this.angle = last.angle ?? this.angle
    this.pos = cloneVec2(last.pos)
    this.remoteMoveFrames = []
    return true
  }

  syncRemoteMoveFrames(now = performance.now()): boolean {
    if (!this.remoteMoveFrames.length) {
      return false
    }

    let hasPositionUpdate = false
    while (
      this.remoteMoveFrames.length &&
      this.remoteMoveFrames[0]!.t <= now - this.remoteMoveFrameStart
      ) {
      const frame = this.remoteMoveFrames.shift()!
      this.angle = frame.angle ?? this.angle
      this.pos = cloneVec2(frame.pos);
      hasPositionUpdate = true
    }

    return hasPositionUpdate
  }

  addCommand(c: commandstate, replace = false) {
    const command = JSON.parse(JSON.stringify(c)); // Safe copy object

    if (replace) {
      this.clearCommands()
    }
    this.commands = this.commands.filter(cmd =>
      !(cmd.type === UnitCommandTypes.Wait &&
        (cmd.state.wait === 0 || cmd.state.wait === Infinity))
    )
    if (command.type === UnitCommandTypes.Attack) {
      this.commands = this.commands.filter(cmd => cmd.type !== UnitCommandTypes.Attack)
    }
    this.commands.push(command)
    this.refreshFuturePos();
    this.refreshAngleFromCommands();
    this.setDirty()
    window.ROOM_WORLD.units.withNewCommands.delete(this.id)
  }

  getCommands() {
    return this.commands.map(c => createUnitCommand(c));
  }

  setCommands(commands: BaseCommand<UnitCommandTypes, unknown>[]) {
    this.commands = commands.map(c => JSON.parse(JSON.stringify(c.getState())));
    this.refreshFuturePos();
    this.refreshAngleFromCommands();
    this.setDirty();
    window.ROOM_WORLD.units.withNewCommands.delete(this.id)
  }

  clearCommands() {
    this.commands = []
    this.refreshFuturePos();
    this.setDirty();
    window.ROOM_WORLD.events.emit('changed', { reason: 'unit' });
    window.ROOM_WORLD.units.withNewCommands.delete(this.id)
  }

  setFormation(formation: FormationType) {
    if (!getUnitFormationTypes(this.type).includes(formation)) return
    this.formation = formation;
    this.setDirty();
    window.ROOM_WORLD.events.emit('changed', { reason: 'unit' });
    window.ROOM_WORLD.units.withNewCommands.delete(this.id)
  }

  linkMessage(id: uuid) {
    for (const m of this.messagesLinked) {
      if (m.id === id) return
    }
    this.messagesLinked.push({id: id, time: window.ROOM_WORLD.time});
    this.setDirty();
    window.ROOM_WORLD.events.emit('changed', { reason: 'unit' });
  }

  get messages(): ChatMessage[] {
    const result: ChatMessage[] = []

    for (const messageLinked of this.messagesLinked) {
      const m = window.ROOM_WORLD.messages.get(messageLinked.id)
      if (!m) continue
      result.push({
        ...m,
        time: messageLinked.time,
      })
    }

    return result
  }

  getTriggerObjects(): BaseTrigger[] {
    return this.triggers
  }

  getTriggers(): UnitTriggerState[] {
    return this.triggers.map((trigger) => trigger.getState())
  }

  setTriggers(triggers: UnitTriggerState[]) {
    this.triggers = createUnitTriggers(triggers)
    this.setDirty()
  }

  hasTrigger(type: string): boolean {
    return this.triggers.some((trigger) => trigger.type === type)
  }

  getAiTriggers(): UnitTriggerState[] {
    return this.getTriggers()
  }

  setAiTriggers(triggers: UnitTriggerState[]) {
    this.setTriggers(triggers)
  }

  touchAiTrigger(index: number) {
    const trigger = this.triggers[index]
    if (!trigger) return
    trigger.markFired()
    this.setDirty()
  }

  get periodicBatch(): boolean {
    return this.hasTrigger(UnitTriggerTypes.Periodic)
  }

  set periodicBatch(enabled: boolean) {
    this.setPeriodicBatch(Boolean(enabled))
  }

  setPeriodicBatch(enabled: boolean) {
    const next: UnitTriggerState[] = this.getTriggers().filter((trigger) => trigger.type !== UnitTriggerTypes.Periodic)
    if (enabled) next.push({ type: UnitTriggerTypes.Periodic })
    this.setTriggers(next)
  }

  activateAbility(newAbilityType: UnitAbilityType | null) {
    this.activeAbilityType = newAbilityType
    this.setDirty()
  }

  getFormation(): FormationType {
    return this.formation
  }

  getEffectiveFormation(): FormationType {
    // A camp stays a camp in a house: it still takes time to leave.
    if (hasFormationTag(this.formation, 'cant_move')) return this.formation
    return getEnvironmentForcedFormation(this.envState) ?? this.formation
  }

  refreshFuturePos(): void {
    for (const cmd of this.getCommands().slice().reverse()) {
      if (cmd.type !== UnitCommandTypes.Move) continue;

      const state = cmd.getState().state as MoveCommandState
      this.futurePos = state.target
      return
    }
    this.futurePos = null
  }

  private refreshAngleFromCommands() {
    const attackCommand = this.commands.find((cmd) => cmd.type === UnitCommandTypes.Attack)
    if (attackCommand) {
      if (attackCommand.state.inaccuracyPoint) {
        this.rotateTowardsPoint(attackCommand.state.inaccuracyPoint)
        return
      }

      const nearestTarget = attackCommand.state.targets
        .map((targetId) => window.ROOM_WORLD.units.get(targetId))
        .filter((unit): unit is BaseUnit => !!unit && unit.alive && unit.team !== this.team)
        .sort((a, b) => {
          const distA = Math.hypot(a.pos.x - this.pos.x, a.pos.y - this.pos.y)
          const distB = Math.hypot(b.pos.x - this.pos.x, b.pos.y - this.pos.y)
          return distA - distB
        })[0]

      if (nearestTarget) {
        this.rotateTowardsPoint(nearestTarget.pos)
        return
      }

      if (attackCommand.state.directViewTargetPoint) {
        this.rotateTowardsPoint(attackCommand.state.directViewTargetPoint)
        return
      }
    }

    const firstMoveCommand = this.commands.find((cmd) => cmd.type === UnitCommandTypes.Move)
    if (firstMoveCommand?.state.facing != null) {
      this.angle = firstMoveCommand.state.facing
    } else if (firstMoveCommand) {
      this.rotateTowardsPoint(firstMoveCommand.state.target)
    }
  }

  private rotateTowardsPoint(target: vec2) {
    const dx = target.x - this.pos.x
    const dy = target.y - this.pos.y
    if (dx === 0 && dy === 0) return

    const tau = Math.PI * 2
    // Unit textures are "forward = top", so shift from +X-based angle.
    const angle = Math.atan2(dy, dx) + Math.PI / 2
    this.angle = ((angle % tau) + tau) % tau
  }

  setAutoAttack(autoAttack: boolean) {
    this.autoAttack = autoAttack;
    if (!autoAttack) {
      const nextCommands = this.commands.filter((command) => command.type !== UnitCommandTypes.Attack)
      if (nextCommands.length !== this.commands.length) {
        this.commands = nextCommands
        this.refreshFuturePos()
        this.refreshAngleFromCommands()
      }
    }
    this.setDirty();
  }

  setFormationMoveMinSpeed(speed: number | null) {
    const next = (typeof speed === 'number' && Number.isFinite(speed) && speed > 0) ? speed : null
    if (this.formationMoveMinSpeed === next) return
    this.formationMoveMinSpeed = next
    this.setDirty()
  }

  setColumnLagSpeedMultiplier(multiplier: number | null) {
    const next = (
      typeof multiplier === 'number'
      && Number.isFinite(multiplier)
      && multiplier > 0
      && multiplier <= 2
    ) ? multiplier : 1
    if (this.columnLagSpeedMultiplier === next) return
    this.columnLagSpeedMultiplier = next
    this.setDirty()
  }

  // Backward-compatible alias for old calls.
  setFormationMoveSpeedOverride(speed: number | null) {
    this.setFormationMoveMinSpeed(speed)
  }

  get isRetreat() {
    // Without the command queue there is nothing to read it from, so a player
    // takes the synced flag on faith.
    if (!hasEngineAuthority() && window.PLAYER.team !== Team.SPECTATOR) {
      return this.isRetreatState
    }
    return this.commands.map(c => c.type).includes(UnitCommandTypes.Retreat)
  }
}
