import { Team } from '@/enums/teamKeys'
import { unitType } from '@/engine/units/types'

/**
 * How a side's force is allotted during planning.
 *
 * `static` holds each type to its own limit. `shop` keeps those limits as the
 * most of a type a side may field, and on top of them gives the side a purse
 * its units are paid from. The general is never bought: in both modes only its
 * limit applies.
 */
export const UNIT_LIMIT_MODES = ['static', 'shop'] as const
export type UnitLimitMode = (typeof UNIT_LIMIT_MODES)[number]

export type LimitTeam = Team.RED | Team.BLUE
export const LIMIT_TEAMS: LimitTeam[] = [Team.RED, Team.BLUE]

/** Room options that together describe the force allowance. */
export type UnitLimitOptions = {
  unitLimitMode: UnitLimitMode
  teamUnitLimits: Record<LimitTeam, Record<string, number>>
  teamUnitPoints: Record<LimitTeam, number>
  unitCosts: Record<string, number>
}

/** What a number input holds: a number, or an empty string once cleared. */
type NumberInput = number | ''

/** The same settings while they are being edited, blanks included. */
export type UnitLimitsDraft = {
  mode: UnitLimitMode
  limits: Record<LimitTeam, Record<string, NumberInput>>
  points: Record<LimitTeam, NumberInput>
  costs: Record<string, NumberInput>
}

const DEFAULT_TEAM_POINTS = 300
const DEFAULT_UNIT_COST = 10
const DEFAULT_GENERAL_LIMIT = 1

/** The bot room allocator's prices on the server, times ten to stay whole. */
const DEFAULT_UNIT_COSTS: Record<string, number> = {
  infantry: 10,
  militia: 5,
  marine: 20,
  artillery: 15,
  cavalry: 12,
  gatling: 150,
}

export function isLimitTeam(team: string): team is LimitTeam {
  return team === Team.RED || team === Team.BLUE
}

export function isGeneralType(type: string): boolean {
  return type === unitType.GENERAL
}

function toCount(value: unknown): number {
  return Math.max(0, Math.floor(Number(value) || 0))
}

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

/* ================= room state ================= */

export function isUnitShopEnabled(): boolean {
  return window.ROOM_SETTINGS?.unitLimitMode === 'shop'
}

/** Price of one unit; free for the general and for a type nobody priced. */
export function getUnitCost(type: string): number {
  if (isGeneralType(type)) return 0
  return toCount(window.ROOM_SETTINGS?.unitCosts?.[type])
}

export function getTeamUnitPoints(team: string): number {
  return toCount(window.ROOM_SETTINGS?.teamUnitPoints?.[team])
}

/** Points the given force costs, by how many of each type it has. */
export function getForceCost(usage: Record<string, number>): number {
  return Object.entries(usage)
    .reduce((total, [type, used]) => total + getUnitCost(type) * used, 0)
}

/* ================= editing ================= */

export function createUnitLimitsDraft(options?: Record<string, unknown>): UnitLimitsDraft {
  const readLimits = (team: LimitTeam) => Object.fromEntries(
    // The server stores a forbidden type as null, which a number field shows as 0.
    Object.entries(toRecord(toRecord(options?.teamUnitLimits)[team]))
      .map(([type, value]) => [type, toCount(value)]),
  )
  const points = toRecord(options?.teamUnitPoints)
  const readPoints = (team: LimitTeam) =>
    team in points ? toCount(points[team]) : DEFAULT_TEAM_POINTS

  return {
    mode: options?.unitLimitMode === 'shop' ? 'shop' : 'static',
    limits: { [Team.RED]: readLimits(Team.RED), [Team.BLUE]: readLimits(Team.BLUE) },
    points: { [Team.RED]: readPoints(Team.RED), [Team.BLUE]: readPoints(Team.BLUE) },
    costs: Object.fromEntries(
      Object.entries(toRecord(options?.unitCosts)).map(([type, cost]) => [type, toCount(cost)]),
    ),
  }
}

/**
 * Fills in what a shop cannot do without: a price for every type, and a limit
 * for the general, which would otherwise be free and unlimited.
 */
export function seedShopDraft(draft: UnitLimitsDraft, types: string[]): void {
  for (const type of types) {
    if (isGeneralType(type)) {
      for (const team of LIMIT_TEAMS) draft.limits[team][type] ??= DEFAULT_GENERAL_LIMIT
      continue
    }
    draft.costs[type] ??= DEFAULT_UNIT_COSTS[type] ?? DEFAULT_UNIT_COST
  }
}

/** Blank limits are dropped rather than sent as zero: they mean "unlimited". */
export function toUnitLimitOptions(draft: UnitLimitsDraft, types: string[]): UnitLimitOptions {
  const limitsFor = (team: LimitTeam) => {
    const result: Record<string, number> = {}
    for (const type of types) {
      const value = draft.limits[team][type] ?? ''
      if (value !== '') result[type] = toCount(value)
      else if (draft.mode === 'shop' && isGeneralType(type)) result[type] = DEFAULT_GENERAL_LIMIT
    }
    return result
  }

  return {
    unitLimitMode: draft.mode,
    teamUnitLimits: { [Team.RED]: limitsFor(Team.RED), [Team.BLUE]: limitsFor(Team.BLUE) },
    teamUnitPoints: {
      [Team.RED]: toCount(draft.points[Team.RED]),
      [Team.BLUE]: toCount(draft.points[Team.BLUE]),
    },
    unitCosts: Object.fromEntries(
      types
        .filter((type) => !isGeneralType(type) && type in draft.costs)
        .map((type) => [type, toCount(draft.costs[type])]),
    ),
  }
}
