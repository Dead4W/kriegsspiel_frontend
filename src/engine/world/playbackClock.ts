/** Отрезок времени, который описывает пакет, по часам отправителя (Date.now). */
export type PacketTimeline = {
  /** CLIENT_ID отправителя: у его курсора, линейки и рисования одни часы */
  id: string
  startedAt: number
  sentAt: number
}

/** Запас сверх самого медленного из недавних пакетов: платим задержкой за плавность */
export const PLAYBACK_MARGIN_MS = 40
/** По скольким пакетам судим о разбросе доставки (около двух секунд движения) */
const HISTORY_SIZE = 15
/** Молчание, после которого отправитель считается остановившимся */
const IDLE_MS = 300
/** За пакет сдвигаем часы не больше чем на это: на экране такое незаметно */
const MAX_STEP_MS = 8
/** Такое расхождение — уже перевод часов отправителя, а не сеть */
const MAX_LAG_MS = 2_000

type SenderClock = {
  /** Время получателя минус время отправителя, с учётом буфера */
  offset: number
  startedAt: number
  sentAt: number
  required: number[]
}

/**
 * Переводит время получателя во время отправителя, немного отставая.
 * Пакеты приходят неравномерно; если проигрывать каждый с момента прихода, на
 * стыках движение то замирает, то прыгает. На общей шкале они стыкуются ровно.
 */
export class playbackclock {
  private senders = new Map<string, SenderClock>()

  receive({ id, startedAt, sentAt }: PacketTimeline, now = performance.now()) {
    const clock = this.senders.get(id)
    // Курсор и линейка одного пакета несут один и тот же отрезок.
    if (clock && clock.startedAt === startedAt && clock.sentAt === sentAt) return

    // При меньшем сдвиге начало пакета должно было быть показано до его прихода.
    const required = now - startedAt
    const isResumed = !clock
      || now - clock.offset - clock.sentAt > IDLE_MS
      || clock.offset - required > MAX_LAG_MS
    if (isResumed) {
      this.senders.set(id, { offset: required + PLAYBACK_MARGIN_MS, startedAt, sentAt, required: [required] })
      return
    }

    clock.required = [...clock.required, required].slice(-HISTORY_SIZE)
    const target = Math.max(...clock.required) + PLAYBACK_MARGIN_MS
    const step = Math.max(-MAX_STEP_MS, Math.min(MAX_STEP_MS, target - clock.offset))
    clock.offset = Math.max(required, clock.offset + step)
    clock.startedAt = startedAt
    clock.sentAt = sentAt
  }

  /** Какой момент отправителя показывать сейчас; без часов — время получателя. */
  timeOf(id: string | undefined, now = performance.now()): number {
    return now - (id !== undefined ? this.senders.get(id)?.offset ?? 0 : 0)
  }

  has(id: string) {
    return this.senders.has(id)
  }
}
