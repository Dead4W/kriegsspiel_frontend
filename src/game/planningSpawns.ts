import { RoomGameStage } from '@/enums/roomStage'
import { Team } from '@/enums/teamKeys'
import { unitType, type unitstate } from '@/engine/units/types'
import {
  getForceCost,
  getTeamUnitPoints,
  getUnitCost,
  isLimitTeam,
  isUnitShopEnabled,
  LIMIT_TEAMS,
} from '@/game/unitLimits'

type Point = { x: number; y: number }

export type SpawnRect = {
  from: Point
  to: Point
}

type TeamSettings = {
  spawns?: unknown
}

type RoomParamsSettings = {
  activeZones?: unknown
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value
}

function toPoint(value: unknown): Point | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const x = toFiniteNumber(record.x)
  const y = toFiniteNumber(record.y)
  if (x == null || y == null) return null
  return { x, y }
}

function normalizeRect(value: unknown): SpawnRect | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const from = toPoint(record.from)
  const to = toPoint(record.to)
  if (!from || !to) return null
  return {
    from: {
      x: Math.min(from.x, to.x),
      y: Math.min(from.y, to.y),
    },
    to: {
      x: Math.max(from.x, to.x),
      y: Math.max(from.y, to.y),
    },
  }
}

function getPerTeamSettings(): Record<string, TeamSettings> {
  const fromSettings = window.ROOM_SETTINGS?.perTeamSettings
  if (fromSettings && typeof fromSettings === 'object') {
    return fromSettings as Record<string, TeamSettings>
  }
  const fromParams = window.ROOM_PARAMS?.perTeamSettings
  if (fromParams && typeof fromParams === 'object') {
    return fromParams as Record<string, TeamSettings>
  }
  return {}
}

export function getTeamSpawnRects(team: string): SpawnRect[] {
  if (team !== Team.RED && team !== Team.BLUE) return []
  const perTeamSettings = getPerTeamSettings()
  const rawSpawns = perTeamSettings[team]?.spawns
  if (!Array.isArray(rawSpawns)) return []
  return rawSpawns
    .map(normalizeRect)
    .filter((rect): rect is SpawnRect => rect !== null)
}

export function isPointInsideSpawnRect(pos: Point, rect: SpawnRect): boolean {
  return (
    pos.x >= rect.from.x
    && pos.x <= rect.to.x
    && pos.y >= rect.from.y
    && pos.y <= rect.to.y
  )
}

function getRoomParamsSource(): RoomParamsSettings {
  const fromParams = window.ROOM_PARAMS
  if (fromParams && typeof fromParams === 'object') {
    return fromParams as RoomParamsSettings
  }
  const fromSettings = window.ROOM_SETTINGS as Record<string, unknown>
  if (fromSettings && typeof fromSettings === 'object') {
    return fromSettings as RoomParamsSettings
  }
  return {}
}

const EMPTY_RECTS: SpawnRect[] = []

// activeZones всегда переприсваивается новым массивом (сокет и админ-панель
// кладут свежий массив), поэтому его можно использовать как ключ кэша.
// Без этого нормализация крутилась бы на каждый вызов, а он есть в горячих
// путях (проверка позиции юнита, рендер).
const activeZoneRectsCache = new WeakMap<object, SpawnRect[]>()

export function getActiveZoneRects(): SpawnRect[] {
  const source = getRoomParamsSource()
  const rawActiveZones = source.activeZones
  if (!Array.isArray(rawActiveZones)) return EMPTY_RECTS

  const cached = activeZoneRectsCache.get(rawActiveZones)
  if (cached) return cached

  const rects = rawActiveZones
    .map(normalizeRect)
    .filter((rect): rect is SpawnRect => rect !== null)
  activeZoneRectsCache.set(rawActiveZones, rects)
  return rects
}

/**
 * Общий прямоугольник, накрывающий все активные зоны. Зоны могут пересекаться
 * или лежать врозь, поэтому берём объединяющий bbox — именно им ограничивается
 * камера, чтобы остальная карта (а она бывает 12k x 12k) не рендерилась.
 */
export function getActiveZoneBounds(): SpawnRect | null {
  const zones = getActiveZoneRects()
  if (!zones.length) return null

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const zone of zones) {
    if (zone.from.x < minX) minX = zone.from.x
    if (zone.from.y < minY) minY = zone.from.y
    if (zone.to.x > maxX) maxX = zone.to.x
    if (zone.to.y > maxY) maxY = zone.to.y
  }

  if (!(maxX > minX) || !(maxY > minY)) return null
  return { from: { x: minX, y: minY }, to: { x: maxX, y: maxY } }
}

/**
 * Режем ли обзор активными зонами. Полную карту видит только админ на
 * расстановке — ему нужно разметить зоны. В остальных стадиях он смотрит игру
 * так же, как red/blue/spectator.
 */
export function isActiveZoneViewRestricted(stage: RoomGameStage): boolean {
  if (window.PLAYER?.team !== Team.ADMIN) return true
  return stage !== RoomGameStage.PLANNING
}

/** Пределы камеры по активным зонам. null — ограничивать нечем. */
export function getActiveZoneCameraBounds(stage: RoomGameStage): SpawnRect | null {
  if (!isActiveZoneViewRestricted(stage)) return null
  return getActiveZoneBounds()
}

export function isPointInsideAnyRect(pos: Point, rects: SpawnRect[]): boolean {
  return rects.some((rect) => isPointInsideSpawnRect(pos, rect))
}

export function isPointInsideActiveZone(pos: Point): boolean {
  const zones = getActiveZoneRects()
  if (!zones.length) return true
  return isPointInsideAnyRect(pos, zones)
}

export function isPlanningTeamSpawnPointAllowed(team: string, pos: Point): boolean {
  if (!isPointInsideActiveZone(pos)) return false
  if (window.ROOM_WORLD.stage !== RoomGameStage.PLANNING) return true
  const zones = getTeamSpawnRects(team)
  if (!zones.length) return true
  return isPointInsideAnyRect(pos, zones)
}

type HypotheticalUnitLike = {
  team?: string
  hypothetical?: boolean
}

type CollisionUnitLike = {
  id?: string
  type?: string
  alive?: boolean
  pos: Point
}

type CollisionIgnore = {
  ignoreUnitId?: string
  ignoreUnitIds?: Iterable<string>
  movingType?: string
}

/**
 * Same 50 m the umpire uses on a tick (`BaseUnit.COLLISION_RANGE_METERS`).
 * Kept here so planning placement does not import the unit class and cycle
 * through `baseUnit`.
 */
const UNIT_COLLISION_RANGE_METERS = 50

/**
 * Pixel radius the umpire uses on a tick: two units overlap when the
 * distance between them is at most this.
 */
export function getUnitCollisionRangePx(): number {
  const metersPerPixel = Math.max(0.0001, Number(window.ROOM_WORLD?.map?.metersPerPixel) || 1)
  return UNIT_COLLISION_RANGE_METERS / metersPerPixel
}

function unitParticipatesInCollision(unit: { type?: string; alive?: boolean }): boolean {
  if (unit.alive === false) return false
  if (unit.type === unitType.MESSENGER) return false
  return true
}

function collectIgnoredUnitIds(options?: CollisionIgnore): Set<string> {
  const ignore = new Set<string>()
  if (options?.ignoreUnitId) ignore.add(options.ignoreUnitId)
  if (options?.ignoreUnitIds) {
    for (const id of options.ignoreUnitIds) ignore.add(id)
  }
  return ignore
}

/**
 * Whether a living unit already stands within collision range of this point.
 * Messengers do not occupy ground, matching the umpire tick.
 */
export function isPositionOccupiedByUnit(pos: Point, options?: CollisionIgnore): boolean {
  if (options?.movingType === unitType.MESSENGER) return false
  if (!window.ROOM_WORLD?.units) return false

  const range = getUnitCollisionRangePx()
  const ignore = collectIgnoredUnitIds(options)

  return window.ROOM_WORLD.units.list().some((other) => {
    if (ignore.has(other.id)) return false
    if (!unitParticipatesInCollision(other)) return false
    return Math.hypot(other.pos.x - pos.x, other.pos.y - pos.y) <= range
  })
}

/**
 * Planning forbids stacking. War leaves overlap to the umpire tick, which
 * separates standing units after they have moved.
 */
export function isPlanningPositionOccupiedByUnit(pos: Point, options?: CollisionIgnore): boolean {
  if (window.ROOM_WORLD?.stage !== RoomGameStage.PLANNING) return false
  return isPositionOccupiedByUnit(pos, options)
}

/**
 * A dragged group keeps its spacing, so members ignore each other and only
 * refuse a destination that would land on a unit that stays put.
 */
export function wouldPlanningMoveOverlap(
  moving: Array<CollisionUnitLike & { id: string }>,
  destinationOf: (unit: CollisionUnitLike & { id: string }) => Point,
): boolean {
  if (window.ROOM_WORLD?.stage !== RoomGameStage.PLANNING) return false
  const ignoreUnitIds = moving.map((unit) => unit.id)
  return moving.some((unit) =>
    isPlanningPositionOccupiedByUnit(destinationOf(unit), {
      ignoreUnitIds,
      movingType: unit.type,
    }),
  )
}

/**
 * A marker the player put down for the other side, to read vision and plan
 * against. It lives on that player's board only: it is not part of the real
 * force, so spawn rects, unit limits and the umpire's copy of the army ignore
 * it. A real spotted enemy is never hypothetical, and stays the umpire's.
 */
export function isHypotheticalOpponentUnit(unit: HypotheticalUnitLike): boolean {
  const player = window.PLAYER?.team
  if (player !== Team.RED && player !== Team.BLUE) return false
  if (unit.hypothetical !== true) return false
  if (unit.team !== Team.RED && unit.team !== Team.BLUE) return false
  return unit.team !== player
}

/**
 * Whether this client may change a unit already on the board.
 *
 * Own units are fair game. So are hypothetical opponents the player placed.
 * A real enemy that appeared through sight is not: dragging or deleting it
 * would rewrite a report.
 */
export function canPlayerMutateUnit(unit: HypotheticalUnitLike): boolean {
  const player = window.PLAYER?.team
  if (player !== Team.RED && player !== Team.BLUE) return true
  if (unit.team === player) return true
  return isHypotheticalOpponentUnit(unit)
}

/**
 * Whether this client may raise a unit for that side at all.
 *
 * The spawn rects say where a side may stand and the limits say how much of it
 * there may be, but neither says whose force it is — so without this a red
 * player could lay out the real blue army inside the blue spawn zone and under
 * the blue allowance, and every other check would pass it.
 *
 * A hypothetical opponent is the exception: the player is marking a suspected
 * enemy, not raising that side's force. The umpire is exempt because arranging
 * both sides is what an umpire does.
 */
export function isTeamSpawnAllowedForPlayer(team: string, hypothetical = false): boolean {
  const player = window.PLAYER?.team
  if (player !== Team.RED && player !== Team.BLUE) return true
  if (team === player) return true
  return isHypotheticalOpponentUnit({ team, hypothetical })
}

/**
 * Whether a unit may stand at this point during planning.
 *
 * Own units stay inside the spawn rects. A hypothetical opponent may stand
 * anywhere inside the active zone, so the player can walk a marker across the
 * ground and read the vision that position would have.
 */
export function isPlanningUnitPlacementAllowed(
  unit: HypotheticalUnitLike & CollisionUnitLike,
): boolean {
  if (!isPointInsideActiveZone(unit.pos)) return false
  if (isPlanningPositionOccupiedByUnit(unit.pos, { ignoreUnitId: unit.id, movingType: unit.type })) {
    return false
  }
  if (isHypotheticalOpponentUnit(unit)) return true
  return isPlanningTeamSpawnPointAllowed(unit.team ?? '', unit.pos)
}

function getTeamUnitLimitsSource(): Record<string, Record<string, unknown>> {
  const fromSettings = (window.ROOM_SETTINGS as Record<string, unknown>)?.teamUnitLimits
  if (fromSettings && typeof fromSettings === 'object') {
    return fromSettings as Record<string, Record<string, unknown>>
  }
  const fromParams = (window.ROOM_PARAMS as Record<string, unknown>)?.teamUnitLimits
  if (fromParams && typeof fromParams === 'object') {
    return fromParams as Record<string, Record<string, unknown>>
  }
  return {}
}

function normalizePositiveIntOrNull(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const n = Math.floor(value)
  if (n <= 0) return null
  return n
}

function getTeamTypeLimit(team: string, unitType: string): number | null | undefined {
  const source = getTeamUnitLimitsSource()
  const teamLimits = source[team]
  if (!teamLimits || typeof teamLimits !== 'object') return undefined
  if (!(unitType in teamLimits)) return undefined
  return normalizePositiveIntOrNull(teamLimits[unitType])
}

function buildTeamTypeUsageCounters(extraStates: unitstate[] = []): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {
    [Team.RED]: {},
    [Team.BLUE]: {},
  }

  const pushUnit = (team: string, unitType: string) => {
    if (team !== Team.RED && team !== Team.BLUE) return
    if (!unitType) return
    const teamKey: Team.RED | Team.BLUE = team
    const teamUsage = (result[teamKey] ??= {})
    teamUsage[unitType] = (teamUsage[unitType] || 0) + 1
  }

  for (const unit of window.ROOM_WORLD.units.list()) {
    if (unit.hypothetical) continue
    pushUnit(unit.team, unit.type)
  }
  for (const state of extraStates) {
    if (state.hypothetical) continue
    pushUnit(state.team, state.type)
  }

  return result
}

export function isTeamUnitTypeSpawnAllowed(team: string, unitType: string, extraStates: unitstate[] = []): boolean {
  if (team !== Team.RED && team !== Team.BLUE) return true
  const limit = getTeamTypeLimit(team, unitType)
  if (limit === null) return false
  const cost = isPointsBudgetActive() ? getUnitCost(unitType) : 0
  if (limit === undefined && cost <= 0) return true

  const usage = buildTeamTypeUsageCounters(extraStates)[team] ?? {}
  if (limit !== undefined && (usage[unitType] || 0) >= limit) return false
  return cost <= 0 || getForceCost(usage) + cost <= getTeamUnitPoints(team)
}

/**
 * The purse is spent while planning. A unit raised after that is a
 * reinforcement, held only to its type limit.
 */
function isPointsBudgetActive(): boolean {
  return isUnitShopEnabled() && window.ROOM_WORLD?.stage === RoomGameStage.PLANNING
}

export type TeamPointsBudget = {
  team: string
  spent: number
  points: number
}

/** What a side has spent of its purse, or null where no purse applies. */
export function getTeamPointsBudget(team: string): TeamPointsBudget | null {
  if (!isPointsBudgetActive() || !isLimitTeam(team)) return null
  return {
    team,
    spent: getForceCost(buildTeamTypeUsageCounters()[team] ?? {}),
    points: getTeamUnitPoints(team),
  }
}

/** Sides whose force costs more than they were given. */
export function findTeamPointsViolations(): TeamPointsBudget[] {
  return LIMIT_TEAMS
    .map(getTeamPointsBudget)
    .filter((budget): budget is TeamPointsBudget => budget !== null && budget.spent > budget.points)
}

export type UnitLimitViolation = {
  team: string
  unitType: string
  used: number
  limit: number | null
}

/**
 * Sides that currently stand over their allowance.
 *
 * Spawn already refuses a unit past the limit, but the allowance can be
 * lowered afterwards. War must not start until every listed type is inside it.
 */
export function findTeamUnitLimitViolations(): UnitLimitViolation[] {
  const source = getTeamUnitLimitsSource()
  const usage = buildTeamTypeUsageCounters()
  const violations: UnitLimitViolation[] = []

  for (const team of [Team.RED, Team.BLUE]) {
    const teamLimits = source[team]
    if (!teamLimits || typeof teamLimits !== 'object') continue
    for (const unitType of Object.keys(teamLimits)) {
      const limit = getTeamTypeLimit(team, unitType)
      if (limit === undefined) continue
      const used = usage[team]?.[unitType] || 0
      if (used <= 0) continue
      if (limit === null || used > limit) {
        violations.push({ team, unitType, used, limit })
      }
    }
  }

  return violations
}
