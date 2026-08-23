import { describe, expect, it } from 'vitest'
import {
  formatCountdown,
  readRoomMatchSchedule,
  remainingMs,
  warEndDeadlineMs,
  warStartDeadlineMs,
} from '@/game/matchSchedule'

const createdAt = '2026-08-18T12:00:00.000Z'
const createdAtMs = Date.parse(createdAt)

describe('readRoomMatchSchedule', () => {
  it('accepts a complete room payload', () => {
    expect(readRoomMatchSchedule({
      created_at: createdAt,
      war_started_at: null,
      war_start_after_s: 600,
      war_end_after_s: 3_600,
      human_disconnect_end_s: 300,
    })).toEqual({
      created_at: createdAt,
      war_started_at: null,
      war_start_after_s: 600,
      war_end_after_s: 3_600,
      human_disconnect_end_s: 300,
    })
  })

  it('rejects an incomplete payload', () => {
    expect(readRoomMatchSchedule({ created_at: createdAt, war_start_after_s: 1 })).toBeNull()
  })
})

describe('match deadlines', () => {
  const schedule = {
    created_at: createdAt,
    war_start_after_s: 600,
    war_end_after_s: 3_600,
    human_disconnect_end_s: 300,
  }

  it('starts ten minutes after created_at', () => {
    expect(warStartDeadlineMs(schedule)).toBe(createdAtMs + 600_000)
  })

  it('ends one hour after the scheduled start when war_started_at is missing', () => {
    expect(warEndDeadlineMs(schedule)).toBe(createdAtMs + 600_000 + 3_600_000)
  })

  it('ends one hour after the recorded war start', () => {
    expect(warEndDeadlineMs({
      ...schedule,
      war_started_at: '2026-08-18T12:12:00.000Z',
    })).toBe(Date.parse('2026-08-18T12:12:00.000Z') + 3_600_000)
  })

  it('clamps remaining time at zero', () => {
    expect(remainingMs(createdAtMs, createdAtMs + 1_000)).toBe(0)
    expect(remainingMs(createdAtMs + 5_000, createdAtMs)).toBe(5_000)
  })
})

describe('formatCountdown', () => {
  it('formats minutes and hours', () => {
    expect(formatCountdown(65_000)).toBe('1:05')
    expect(formatCountdown(3_661_000)).toBe('1:01:01')
  })
})
