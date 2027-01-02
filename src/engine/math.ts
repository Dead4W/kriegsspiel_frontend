import type { vec2 } from './types'

export function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}

/** Plain `{x,y}` copy. Vue proxies cannot go through `structuredClone`. */
export function cloneVec2(point: vec2): vec2 {
  return { x: point.x, y: point.y }
}

export function add(a: vec2, b: vec2): vec2 {
  return { x: a.x + b.x, y: a.y + b.y }
}

export function sub(a: vec2, b: vec2): vec2 {
  return { x: a.x - b.x, y: a.y - b.y }
}

export function mul(a: vec2, k: number): vec2 {
  return { x: a.x * k, y: a.y * k }
}

export function normalize(v: vec2): vec2 {
  const len = Math.hypot(v.x, v.y) || 1
  return { x: v.x / len, y: v.y / len }
}

export function dot(a: vec2, b: vec2) {
  return a.x * b.x + a.y * b.y
}

/** Turns a vector around the origin; positive is clockwise on screen. */
export function rotateVec2(v: vec2, angle: number): vec2 {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c }
}

export function centerOf(points: vec2[]): vec2 {
  const sum = points.reduce((acc, point) => add(acc, point), { x: 0, y: 0 })
  return mul(sum, 1 / Math.max(1, points.length))
}

/** Brings an angle into [0, 2π). */
export function normalizeAngle(angle: number): number {
  const tau = Math.PI * 2
  return ((angle % tau) + tau) % tau
}
