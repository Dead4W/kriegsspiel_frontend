export type RoomMatchSchedule = {
  created_at?: string
  war_started_at?: string | null
  war_start_after_s?: number
  war_end_after_s?: number
  human_disconnect_end_s?: number
}

export function parseTimestamp(value: string | null | undefined): number | null {
  if (!value) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function asDurationS(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return Math.floor(value)
}

export function applyRoomMatchSchedule(
  source: (RoomMatchSchedule & { is_bot?: boolean }) | null | undefined,
): RoomMatchSchedule | null {
  if (source?.is_bot === false) {
    delete window.ROOM_MATCH
    return null
  }
  if (!source?.is_bot) {
    return window.ROOM_MATCH ?? null
  }
  const schedule = readRoomMatchSchedule(source)
  if (schedule) {
    window.ROOM_MATCH = {
      ...window.ROOM_MATCH,
      ...schedule,
    }
    return window.ROOM_MATCH
  }
  if (!window.ROOM_MATCH) delete window.ROOM_MATCH
  return window.ROOM_MATCH ?? null
}

export function markWarStarted(at: string | number = Date.now()): void {
  if (!window.ROOM_MATCH || window.ROOM_MATCH.war_started_at) return
  window.ROOM_MATCH = {
    ...window.ROOM_MATCH,
    war_started_at: typeof at === 'number' ? new Date(at).toISOString() : at,
  }
}

export function readRoomMatchSchedule(source: RoomMatchSchedule | null | undefined): RoomMatchSchedule | null {
  if (!source) return null
  const createdAt = typeof source.created_at === 'string' ? source.created_at : null
  const warStartAfterS = asDurationS(source.war_start_after_s)
  const warEndAfterS = asDurationS(source.war_end_after_s)
  const humanDisconnectEndS = asDurationS(source.human_disconnect_end_s)
  if (!createdAt || warStartAfterS == null || warEndAfterS == null || humanDisconnectEndS == null) {
    return null
  }
  return {
    created_at: createdAt,
    war_started_at: typeof source.war_started_at === 'string' ? source.war_started_at : source.war_started_at ?? null,
    war_start_after_s: warStartAfterS,
    war_end_after_s: warEndAfterS,
    human_disconnect_end_s: humanDisconnectEndS,
  }
}

export function warStartDeadlineMs(schedule: RoomMatchSchedule): number | null {
  const createdAt = parseTimestamp(schedule.created_at)
  const delayS = asDurationS(schedule.war_start_after_s)
  if (createdAt == null || delayS == null) return null
  return createdAt + delayS * 1_000
}

export function warEndDeadlineMs(schedule: RoomMatchSchedule): number | null {
  const durationS = asDurationS(schedule.war_end_after_s)
  if (durationS == null) return null
  const startedAt = parseTimestamp(schedule.war_started_at) ?? warStartDeadlineMs(schedule)
  if (startedAt == null) return null
  return startedAt + durationS * 1_000
}

export function remainingMs(deadline: number | null, now: number): number | null {
  if (deadline == null) return null
  return Math.max(0, deadline - now)
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function formatDuration(ms: number): string {
  return formatCountdown(ms)
}
