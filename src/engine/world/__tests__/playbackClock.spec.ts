import { beforeAll, describe, expect, it } from "vitest";
import { cursorregistry } from "@/engine/world/cursorregistry";
import { Team } from "@/enums/teamKeys";

const SKEW = 1_700_000_000_000; // часы отправителя не совпадают с часами получателя

beforeAll(() => {
  window.PLAYER = { ...window.PLAYER, name: "p", team: Team.RED };
});

/** Курсор едет ровно 1 единицу/мс; возвращает сдвиги на экране за каждые 16 мс. */
function playSteps(latencies: number[], withTimeline = true) {
  const local = new cursorregistry();
  const remote = new cursorregistry();
  const BATCH = 150;
  const arrivals: { at: number; apply: () => void }[] = [];
  let lastArrival = 0;
  for (let i = 0; i < 60; i++) {
    const start = i * BATCH;
    for (let t = start; t < start + BATCH; t += 16) local.setCurrentPos({ x: t, y: 0 }, t);
    const sent = local.takeMoveFrames(start, start + BATCH)!;
    const timeline = { id: "p", startedAt: SKEW + start, sentAt: SKEW + start + BATCH };
    const at = Math.max(lastArrival, start + BATCH + latencies[i % latencies.length]!);
    lastArrival = at;
    arrivals.push({ at, apply: () => remote.upsertRemoteCursor(withTimeline ? { ...sent, timeline } : sent, at) });
  }
  const steps: number[] = [];
  let previous: number | null = null;
  for (let now = 0; now < 60 * BATCH; now += 16) {
    while (arrivals[0] && arrivals[0].at <= now) arrivals.shift()!.apply();
    const x = remote.getRemoteCursors(now)[0]?.pos.x;
    if (x === undefined) continue;
    // Первые две секунды часы ещё узнают разброс доставки.
    if (previous !== null && now > 2_500) steps.push(x - previous);
    previous = x;
  }
  return steps;
}

describe("playback clock", () => {
  const JITTER = [20, 90, 35, 110, 25, 60, 20];

  it("moves the cursor evenly despite uneven delivery", () => {
    const steps = playSteps(JITTER);
    expect(Math.min(...steps)).toBeGreaterThan(0);
    expect(Math.max(...steps)).toBeLessThan(40);
  });

  it("plays packets of older clients from arrival", () => {
    const steps = playSteps(JITTER, false);
    expect(Math.max(...steps)).toBeGreaterThan(40);
  });

  it("resumes after a pause with a short delay, not the accumulated one", () => {
    const remote = new cursorregistry();
    const send = (start: number, at: number, x: number) => remote.upsertRemoteCursor({
      name: "p", team: Team.RED, lastSeen: 0, pos: { x, y: 0 },
      frames: [{ t: 0, pos: { x, y: 0 } }, { t: 150, pos: { x: x + 150, y: 0 } }],
      timeline: { id: "p", startedAt: start, sentAt: start + 150 },
    }, at);
    send(0, 900, 0);
    send(10_000, 10_170, 150);
    expect(remote.getRemoteCursors(10_170)[0]!.pos.x).toBe(150);
    expect(remote.getRemoteCursors(10_170 + 40 + 150)[0]!.pos.x).toBe(300);
  });
});
