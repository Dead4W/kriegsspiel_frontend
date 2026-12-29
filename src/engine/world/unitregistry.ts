import {type unitstate, type unitTeam, unitType, type uuid} from '@/engine/units/types'
import {BaseUnit} from '@/engine/units/baseUnit'
import {createUnit} from '@/engine/units'
import { readUnitTriggerStates } from '@/engine/units/triggers'
import type {MoveFrame, vec2} from "@/engine/types.ts";
import {buildVisionPolygon, pointInPolygon} from "@/engine/2d/render";
import {Team} from "@/enums/teamKeys.ts";
import {CHAIN_RANGE_METERS, collectChainLinkedUnitIds} from "@/engine/world/commandChain.ts";
import {shouldInterpolateRemoteUnitMoves} from "@/engine/world/remoteUnitIngest.ts";
import { cloneVec2 } from "@/engine/math.ts";

export type UnitDirtyObject = {
  unit: unitstate,
  frames: MoveFrame[],
}

export type GeneralDirectViewEntry = {
  id: uuid
  isDirectChain: boolean
}

// Compared apart from the rest of the state, because they are also moved by the
// interpolation of remote frames, which must not be sent back.
const TRANSFORM_STATE_KEYS = ['pos', 'angle'] as const satisfies readonly (keyof unitstate)[]

type SyncedUnitState = {
  /** JSON of unitstate without the transform keys. */
  rest: string
  pos: vec2
  angle: number
}

export class unitregistry {
  private map = new Map<uuid, BaseUnit>()
  private dirty = new Set<uuid>()
  private dirtyRemove = new Set<uuid>()
  private dirtyMoveFrames = new Map<uuid, MoveFrame[]>()
  private syncedStates = new Map<uuid, SyncedUnitState>()
  public withNewCommandsTmp = new Set<uuid>()
  public withNewCommands = new Set<uuid>()


  upsert(state: unitstate, source: 'local' | 'remote' = 'local'): BaseUnit {
    const existing = this.map.get(state.id)
    if (existing) {
      const preservedAuthor = existing.roomMapUserId
      const { periodicBatch, triggers, aiTriggers, ...rest } = state
      if (typeof rest.angle !== 'number') delete rest.angle
      Object.assign(existing, rest)
      if (rest.pos) {
        existing.pos = cloneVec2(rest.pos)
      }
      if (preservedAuthor > 0) {
        existing.roomMapUserId = preservedAuthor
      }
      existing.setTriggers(readUnitTriggerStates({ triggers, aiTriggers, periodicBatch }))
      if (!Array.isArray(existing.hpHistory)) existing.hpHistory = []
      existing.hpLost5min = typeof existing.hpLost5min === 'number' && Number.isFinite(existing.hpLost5min)
        ? Math.max(0, existing.hpLost5min)
        : null
      // Commands may have changed with a remote snapshot. Keep the cached
      // destination marker in sync with the commands used to draw its path.
      existing.refreshFuturePos()
      if (source === 'remote') {
        if (rest.angle !== undefined) existing.setPendingRemoteAngle(rest.angle)
        this.dirty.delete(existing.id)
        this.markSynced(existing)
      }
      return existing
    }

    if (source == 'local') {
      this.dirty.add(state.id)
    }
    const u = createUnit(state)
    this.map.set(u.id, u)
    if (source === 'remote') this.markSynced(u)
    return u
  }

  addUnitDirty(id: uuid) {
    this.dirty.add(id);
  }

  /**
   * Accepts the current state as already known by the server, so it is not sent
   * back. Must be called for every unit mutated from an incoming socket message.
   */
  markSynced(unit: BaseUnit | uuid) {
    const u = typeof unit === 'string' ? this.get(unit) : unit
    if (!u) return
    this.syncedStates.set(u.id, this.readSyncedState(u))
  }

  private readSyncedState(unit: BaseUnit): SyncedUnitState {
    const rest: Partial<unitstate> = unit.toState()
    for (const key of TRANSFORM_STATE_KEYS) {
      delete rest[key]
    }
    return {
      rest: JSON.stringify(rest),
      pos: { ...unit.pos },
      angle: unit.angle,
    }
  }

  private hasUnsyncedChanges(unit: BaseUnit, current: SyncedUnitState): boolean {
    const synced = this.syncedStates.get(unit.id)
    if (!synced) return true
    if (synced.rest !== current.rest) return true
    // While remote frames are playing the unit moves on its own, the final
    // transform is accepted in syncRemoteMoveFrames() or world.drags.
    if (unit.hasPendingRemoteFrames() || unit.isRemotelyDragged) return false
    return synced.angle !== current.angle
      || synced.pos.x !== current.pos.x
      || synced.pos.y !== current.pos.y
  }

  /**
   * Applies every pending remote path at once. Leaves the destination
   * unsynced so the next dirty flush sends where the unit actually stands.
   */
  settleRemoteMoveFrames(): number {
    let settled = 0
    for (const unit of this.map.values()) {
      if (!unit.settleRemoteMoveFrames()) continue
      settled += 1
    }
    return settled
  }

  getDirty(): UnitDirtyObject[] {
    if (!shouldInterpolateRemoteUnitMoves()) {
      this.settleRemoteMoveFrames()
    }
    const list: UnitDirtyObject[] = []
    for (const u of this.map.values()) {
      const current = this.readSyncedState(u)
      if (!this.hasUnsyncedChanges(u, current) && !this.dirty.has(u.id)) continue

      const moveFrames = this.dirtyMoveFrames.get(u.id) ?? [];
      if (moveFrames.length > 0) {
        moveFrames.push({
          t: moveFrames[moveFrames.length-1]!.t + 1,
          pos: u.pos,
        });
      }
      list.push({
        unit: u.toState(),
        frames: moveFrames,
      });
      this.syncedStates.set(u.id, current)
      u.isDirty = false;
    }
    this.dirty.clear();
    this.dirtyMoveFrames.clear()

    return list;
  }

  addDirtyMove(id: uuid, frame: MoveFrame) {
    let list = this.dirtyMoveFrames.get(id)
    if (!list) {
      list = []
      this.dirtyMoveFrames.set(id, list)
    }
    list.push(frame)
  }

  getDirtyRemove(): uuid[] {
    const values = [...this.dirtyRemove.values()]
    this.dirtyRemove.clear()
    return values;
  }

  remove(id: uuid, source: 'local' | 'remote' = 'local') {
    // const u = this.get(id)!;
    // if (
    //   source === 'local'
    //   && window.ROOM_WORLD.stage !== RoomGameStage.PLANNING
    //   && window.PLAYER.team !== Team.ADMIN
    //   && u.team === window.PLAYER.team
    // ) {
    //   return;
    // }
    this.map.delete(id)
    this.syncedStates.delete(id)
    this.dirtyMoveFrames.delete(id)
    this.dirty.delete(id)
    if (source === 'local') this.dirtyRemove.add(id)
  }

  list(): BaseUnit[] {
    return [...this.map.values()]
  }

  syncRemoteMoveFrames(now = performance.now()): boolean {
    let hasAnyUpdate = false
    for (const unit of this.map.values()) {
      if (!unit.syncRemoteMoveFrames(now)) continue
      hasAnyUpdate = true
      if (!unit.hasPendingRemoteFrames()) {
        this.markTransformSynced(unit)
      }
    }
    return hasAnyUpdate
  }

  /** Keeps unsent changes of the other fields, unlike markSynced(). */
  markTransformSynced(unit: BaseUnit) {
    const synced = this.syncedStates.get(unit.id)
    if (!synced) return
    synced.pos = { ...unit.pos }
    synced.angle = unit.angle
  }

  get(id: uuid): BaseUnit | null {
    return this.map.get(id) ?? null
  }

  clearSelection() {
    for (const u of this.map.values()) {
      u.selected = false
      u.futureSelected = false
    }
  }

  getSelected(): BaseUnit[] {
    return [...this.map.values()].filter(u => u.selected)
  }

  pickAt(pos: vec2, radius = 15, isFuture: boolean = false): BaseUnit | null {
    const units = Array.from(this.map.values())
      .sort((a, b) => b.lastSelected - a.lastSelected)

    for (let i = 0; i < units.length; i++) {
      const u = units[i] as BaseUnit

      let dx: number, dy: number = 0;
      if (isFuture) {
        if (!u.futurePos) continue;
        dx = u.futurePos.x - pos.x;
        dy = u.futurePos.y - pos.y;
      } else {
        dx = u.pos.x - pos.x;
        dy = u.pos.y - pos.y;
      }
      if (dx * dx + dy * dy <= radius * radius) {
        u.lastSelected = performance.now();
        return u
      }
    }

    return null
  }

  select(u: BaseUnit): void {
    u.selected = true
    u.lastSelected = performance.now();
  }

  selectInRect(
    a: vec2,
    b: vec2,
    isPreview: boolean,
    getUnitRadius: (unit: BaseUnit) => number = () => 0
  ) {
    const minX = Math.min(a.x, b.x)
    const maxX = Math.max(a.x, b.x)
    const minY = Math.min(a.y, b.y)
    const maxY = Math.max(a.y, b.y)

    for (const u of this.map.values()) {
      // Рамка задевает юнит, если пересекается с его приблизительным hitbox.
      const radius = getUnitRadius(u)
      const isSelected = u.pos.x >= minX - radius &&
        u.pos.x <= maxX + radius &&
        u.pos.y >= minY - radius &&
        u.pos.y <= maxY + radius;
      let isFutureSelected = false;
      if (u.futurePos) {
        isFutureSelected = u.futurePos.x >= minX - radius &&
          u.futurePos.x <= maxX + radius &&
          u.futurePos.y >= minY - radius &&
          u.futurePos.y <= maxY + radius;
      }
      u.lastSelected = performance.now()
      if (isPreview) {
        u.previewSelected = isSelected;
        u.previewFutureSelected = isFutureSelected;
      } else {
        u.selected = isSelected || isFutureSelected;
        u.futureSelected = isFutureSelected;
      }
    }
  }

  getDirectViewByGenerals(): Map<unitTeam, GeneralDirectViewEntry[]> {
    const directViewByTeam = new Map<unitTeam, GeneralDirectViewEntry[]>();
    const directViewByTeamSet = new Map<unitTeam, Set<uuid>>();
    const strictDirectViewByTeamSet = new Map<unitTeam, Set<uuid>>();
    directViewByTeam.set(Team.RED, [])
    directViewByTeam.set(Team.BLUE, [])
    directViewByTeamSet.set(Team.RED, new Set())
    directViewByTeamSet.set(Team.BLUE, new Set())
    strictDirectViewByTeamSet.set(Team.RED, new Set())
    strictDirectViewByTeamSet.set(Team.BLUE, new Set())
    const seenByUnit = new Map<uuid, Set<number>>()

    const addSeenRoomUserId = (unit: BaseUnit, roomUserId: number) => {
      if (roomUserId <= 0) return
      if (!seenByUnit.has(unit.id)) {
        seenByUnit.set(unit.id, new Set())
      }
      seenByUnit.get(unit.id)!.add(roomUserId)
    }

    const units = this.list()
    const chainRange = CHAIN_RANGE_METERS / window.ROOM_WORLD.map.metersPerPixel

    const getChainDirectViewUnits = (seedUnits: BaseUnit[], chainTeam: unitTeam): BaseUnit[] => {
      const visited = collectChainLinkedUnitIds(units, seedUnits, chainTeam, chainRange)
      return units.filter(u => visited.has(u.id))
    }

    for (const generalUnit of units) {
      if (generalUnit.team !== Team.RED && generalUnit.team !== Team.BLUE) continue;
      if (generalUnit.type !== unitType.GENERAL) continue;
      addSeenRoomUserId(generalUnit, generalUnit.roomMapUserId)

      const visionUnits = this.getDirectView(generalUnit)
      const strictDirectViewUnitTeam = strictDirectViewByTeamSet
        .get(generalUnit.team)!
      strictDirectViewUnitTeam.add(generalUnit.id)
      for (const visionUnit of visionUnits) {
        strictDirectViewUnitTeam.add(visionUnit.id)
      }

      const directViewUnits = getChainDirectViewUnits([generalUnit, ...visionUnits], generalUnit.team)
      for (const visionUnit of directViewUnits) {
        addSeenRoomUserId(visionUnit, generalUnit.roomMapUserId)
      }
      const directViewUnitTeam = directViewByTeamSet
        .get(generalUnit.team)!
      for (const directViewUnit of directViewUnits) {
        directViewUnitTeam.add(directViewUnit.id)
      }
    }

    for (const team of [Team.RED, Team.BLUE] as unitTeam[]) {
      const strictDirectView = strictDirectViewByTeamSet.get(team)!
      const entries = Array.from(directViewByTeamSet.get(team)!).map((id) => ({
        id,
        isDirectChain: !strictDirectView.has(id),
      }))
      directViewByTeam.set(team, entries)
    }

    const allDirectViewUnitIds = new Set<uuid>([
      ...directViewByTeamSet.get(Team.RED)!,
      ...directViewByTeamSet.get(Team.BLUE)!,
    ])
    const allStrictDirectViewUnitIds = new Set<uuid>([
      ...strictDirectViewByTeamSet.get(Team.RED)!,
      ...strictDirectViewByTeamSet.get(Team.BLUE)!,
    ])
    for (const unit of units) {
      unit.directView = allDirectViewUnitIds.has(unit.id)
      unit.isDirectChain = unit.directView && !allStrictDirectViewUnitIds.has(unit.id)
    }

    for (const unit of units) {
      const next = Array.from(seenByUnit.get(unit.id) ?? []).sort((a, b) => a - b)
      const prev = unit.seenRoomUserIds
      const isSame = prev.length === next.length && prev.every((id, i) => id === next[i])
      if (!isSame) {
        unit.seenRoomUserIds = next
        unit.setDirty()
      }
    }

    return directViewByTeam;
  }

  getDirectView(unit: BaseUnit): BaseUnit[] {
    const result = []
    const visionPoly = buildVisionPolygon(unit, window.ROOM_WORLD)
    for (const u of this.list()) {
      if (u.id === unit.id) continue
      const a = unit.pos
      const b = u.pos
      const d = Math.hypot(b.x - a.x, b.y - a.y);

      if (d > unit.visionRange / window.ROOM_WORLD.map.metersPerPixel) continue;

      if (pointInPolygon(u.pos, visionPoly)) {
        result.push(u)
      }
    }
    return result
  }
}
