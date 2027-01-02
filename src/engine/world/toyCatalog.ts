import { dicePosition, TABLE_MARGIN_X, TABLE_MARGIN_Y } from '../tableRoom'
import type { vec2 } from '../types'

export type Desk = { tw: number; th: number }

type ToySpec = {
  /** Допустимые значения: грань, сторона, уровень или угол в градусах. */
  values: readonly [min: number, max: number]
  initial: number
  /** Сколько длится анимация, мс. */
  duration: number
}
type MovableSpec = ToySpec & {
  radius: number
  /** Предел скорости броска, единиц комнаты в секунду. */
  speed: number
  place: (desk: Desk) => vec2
}

const end = (th: number) => th - TABLE_MARGIN_Y / 2
const sideways = (tw: number) => tw - TABLE_MARGIN_X / 2

const die = (initial: number, dx: number, dy: number): MovableSpec => ({
  values: [1, 6],
  initial,
  duration: 750,
  radius: 2.3,
  speed: 155,
  place: ({ tw, th }) => {
    const dice = dicePosition(tw, th)
    return { x: dice.x + dx, y: dice.y + dy }
  },
})

const block = (initial: number, dx: number, dy: number): MovableSpec => ({
  values: [0, 359],
  initial,
  duration: 900,
  radius: 1.9,
  speed: 120,
  place: ({ tw, th }) => ({ x: tw * 0.3 + dx, y: end(th) + dy }),
})

/** Предметы, которые можно таскать и бросать. */
export const MOVABLES = {
  die1: die(5, -2, -1.5),
  die2: die(3, 2.4, 1.6),
  compass: {
    values: [0, 1],
    initial: 0,
    duration: 1500,
    radius: 6,
    speed: 40,
    place: ({ tw, th }) => ({ x: sideways(tw), y: end(th) }),
  },
  coin: {
    values: [0, 1],
    initial: 1,
    duration: 900,
    radius: 1.6,
    speed: 155,
    place: ({ tw, th }) => {
      const dice = dicePosition(tw, th)
      return th > 24 ? { x: dice.x + 8.5, y: dice.y + 7 } : { x: dice.x + 8, y: dice.y }
    },
  },
  cup: {
    values: [0, 4],
    initial: 4,
    duration: 1500,
    radius: 5,
    speed: 40,
    place: ({ tw }) => ({ x: sideways(tw), y: 0 }),
  },
  cannon: {
    values: [0, 359],
    initial: 180,
    duration: 1100,
    radius: 3.2,
    speed: 60,
    place: ({ tw, th }) => ({ x: tw * 0.3 + 12, y: end(th) }),
  },
  block1: block(6, -4, -2.5),
  block2: block(349, 1, -3),
  block3: block(29, -2, 0.8),
  block4: block(354, 4, 1),
  block5: block(14, 1.6, 4.2),
} satisfies Record<string, MovableSpec>

/** Предметы, которые только нажимаются. */
const FIXED = {
  lamp: { values: [0, 1], initial: 0, duration: 1 },
  letter: { values: [0, 1], initial: 0, duration: 450 },
  cat: { values: [0, 1], initial: 0, duration: 2600 },
} satisfies Record<string, ToySpec>

export type Movable = keyof typeof MOVABLES
export type Toy = Movable | keyof typeof FIXED
export type Block = Extract<Movable, `block${number}`>

const TOYS: Record<Toy, ToySpec> = { ...MOVABLES, ...FIXED }
export const movables = Object.keys(MOVABLES) as Movable[]
export const blocks = movables.filter((item): item is Block => item.startsWith('block'))

/** Сервер названия не проверяет: незнакомый предмет отсеивает клиент. */
export const isToy = (item: unknown): item is Toy =>
  typeof item === 'string' && Object.keys(TOYS).includes(item)
export const isMovable = (item: Toy): item is Movable => item in MOVABLES
export const toySpec = (item: Toy) => TOYS[item]

export const isTurnable = (item: Toy) => item === 'cannon' || item.startsWith('block')
export const blockColor = (item: Block) =>
  item === 'block4' || item === 'block5' ? '#3a5480' : '#8f3a34'

/** У узкой карты кружке и коту не хватает места. */
export function isPresent({ tw, th }: Desk, item: Toy) {
  if (item === 'cup') return th > 42
  if (item === 'cat') return tw > 40 && th > 24
  return true
}

export const CAT_RADIUS = 6
export const catPlace = ({ tw, th }: Desk): vec2 => ({ x: -tw * 0.32, y: -end(th) })

export const normalizeDegrees = (degrees: number) => ((Math.round(degrees) % 360) + 360) % 360

/** Поворот по короткой дуге. */
export function turnBetween(from: number, to: number, t: number) {
  const diff = ((((to - from) % 360) + 540) % 360) - 180
  return from + diff * t
}
