import { Quaternion, Vector3 } from 'three'
import type { Motion } from './deskMotion'

export type Die = 'die1' | 'die2'

// Порядок материалов BoxGeometry: +X, −X, +Y, −Y, +Z, −Z.
export const dieFaces = [3, 4, 5, 2, 1, 6] as const
const up = new Vector3(0, 1, 0)
const normals = [
  new Vector3(1, 0, 0),
  new Vector3(-1, 0, 0),
  up,
  new Vector3(0, -1, 0),
  new Vector3(0, 0, 1),
  new Vector3(0, 0, -1),
]
const resting = new Map<number, Quaternion>(
  dieFaces.map((face, i) => [face, new Quaternion().setFromUnitVectors(normals[i]!, up)]),
)

export function dieRotation(
  item: Die,
  face: number,
  remaining: number,
  from?: Quaternion,
  motion?: Motion,
) {
  const end = resting.get(face)!
  if (remaining <= 0) return end
  const start = from ?? resting.get(item === 'die1' ? 5 : 3)!
  if (remaining >= 1) return start
  const t = 1 - remaining ** 2
  const yaw = item === 'die1' ? -0.3 : 0.5
  const speed = motion ? Math.hypot(motion.vx, motion.vy) : 0
  // Ось качения перпендикулярна броску, в локальных координатах кубика.
  const axis =
    speed && motion
      ? new Vector3(motion.vy, 0, -motion.vx).applyAxisAngle(up, -yaw)
      : new Vector3(1, 0, item === 'die1' ? 0.65 : -0.65)
  axis.normalize()
  const turns = speed > 90 ? 2 : 1
  const spin = new Quaternion().setFromAxisAngle(axis, t * turns * Math.PI * 2)
  return spin.multiply(start.clone().slerp(end, t))
}

// Проекция сверху. У каждой грани собственные оси рисунка, точки вращаются вместе с ней.
export function visibleFaces(rotation: Quaternion) {
  const axes = normals.map((n) => n.clone().applyQuaternion(rotation))
  const u = [5, 4, 0, 0, 0, 1]
  const v = [3, 3, 4, 5, 3, 3]
  return axes.flatMap((normal, i) =>
    normal.y > 0.0001
      ? [{ normal, right: axes[u[i]!]!, down: axes[v[i]!]!, pips: dieFaces[i]! }]
      : [],
  )
}
