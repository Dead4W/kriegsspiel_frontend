import type { vec2 } from "@/engine/types.ts";
import type { commandstate, uuid } from "@/engine/units/types.ts";

/**
 * What a unit does by itself when it meets the enemy, for as long as nobody is
 * near enough to tell it anything else.
 *
 * Only a unit raised with the `scripted` flag takes one. It is set by an order
 * (`contactScript`) and carried out by the umpire's client.
 */
export const ContactScriptTypes = {
  /** Stop, stand and fight. */
  Hold: "hold",
  /** Report what is there and get away without a fight. */
  Scout: "scout",
  /** Come close, make a noise, leave before it costs much. */
  Feint: "feint",
  /** Go to a friend who is fighting nearby and fight beside him. */
  Support: "support",
  /** Fire, step back when he comes close, fire again. */
  Delay: "delay",
  /** Hold fire until he is near. */
  Ambush: "ambush",
  /** Break off at once. */
  Withdraw: "withdraw",
} as const;

export type ContactScriptType = (typeof ContactScriptTypes)[keyof typeof ContactScriptTypes];

/** The part of a script an order writes. */
export type ContactScriptOrder = {
  formations?: { standing: string; moving: string; leaving: string };
  arc?: { facing: vec2; offsetMeters: number; radiusMeters: number };
  script: ContactScriptType;
  /** Where to fall back to. Without it the unit goes straight away from the enemy. */
  rally: vec2 | null;
  /** The distance the script turns on; what it means depends on the script. */
  rangeMeters: number;
  /** Share of full strength it may lose in one contact before leaving. */
  maxLoss: number;
};

/**
 * `waiting` — no contact yet; `engaged` — carrying the script out; `leaving` —
 * on its way to the rally point; `overruled` — an order came during the
 * contact, and the script stays out of it until that contact is over.
 */
export type ContactScriptPhase = "waiting" | "engaged" | "leaving" | "overruled";

export type ContactScriptState = ContactScriptOrder & {
  phase: ContactScriptPhase;
  formationBefore?: string;
  contactSince: string | null;
  lastContact: string | null;
  contactHp: number;
  /** What it was doing when it met the enemy, to go on with afterwards. */
  suspended: commandstate[];
  autoAttackBefore: boolean | null;
  reported: uuid[];
  lastReport: string | null;
};

type Defaults = { rangeMeters: number; maxLoss: number };

const DEFAULTS: Record<ContactScriptType, Defaults> = {
  hold: { rangeMeters: 0, maxLoss: 1 },
  scout: { rangeMeters: 900, maxLoss: 0 },
  feint: { rangeMeters: 600, maxLoss: 0.15 },
  support: { rangeMeters: 1200, maxLoss: 1 },
  delay: { rangeMeters: 500, maxLoss: 0.3 },
  ambush: { rangeMeters: 400, maxLoss: 1 },
  withdraw: { rangeMeters: 900, maxLoss: 0 },
};

const MAX_RANGE_METERS = 3000;
const PHASES: readonly ContactScriptPhase[] = ["waiting", "engaged", "leaving", "overruled"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isContactScriptType(value: unknown): value is ContactScriptType {
  return (Object.values(ContactScriptTypes) as unknown[]).includes(value);
}

function readNumber(value: unknown, fallback: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(max, value))
    : fallback;
}

function readPoint(value: unknown): vec2 | null {
  if (!isRecord(value)) return null;
  const { x, y } = value;
  return typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)
    ? { x, y }
    : null;
}

function readArc(raw: unknown): ContactScriptOrder["arc"] {
  if (!isRecord(raw)) return;
  const facing = readPoint(raw.facing);
  const radiusMeters = readNumber(raw.radiusMeters, 0, MAX_RANGE_METERS);
  const offsetMeters = raw.offsetMeters;
  if (!facing || radiusMeters < 100 || typeof offsetMeters !== "number"
    || !Number.isFinite(offsetMeters) || Math.abs(offsetMeters) > radiusMeters) return;
  const length = Math.hypot(facing.x, facing.y);
  if (!Number.isFinite(length) || length < 0.01) return;
  return { facing: { x: facing.x / length, y: facing.y / length }, offsetMeters, radiusMeters };
}

function readFormations(raw: unknown): ContactScriptOrder["formations"] {
  if (!isRecord(raw)) return;
  const { standing, moving, leaving } = raw;
  if (typeof standing !== "string" || typeof moving !== "string" || typeof leaving !== "string") return;
  return { standing, moving, leaving };
}

/** Reads an order, or nothing where it names no script this engine has. */
export function readContactScriptOrder(raw: unknown): ContactScriptOrder | null {
  if (!isRecord(raw) || !isContactScriptType(raw.script)) return null;
  const defaults = DEFAULTS[raw.script];
  const arc = raw.script === ContactScriptTypes.Hold && readArc(raw.arc);
  const formations = readFormations(raw.formations);
  return {
    script: raw.script,
    ...(arc ? { arc } : {}),
    ...(formations ? { formations } : {}),
    rally: readPoint(raw.rally),
    rangeMeters: readNumber(raw.rangeMeters, defaults.rangeMeters, MAX_RANGE_METERS),
    maxLoss: readNumber(raw.maxLoss, defaults.maxLoss, 1),
  };
}

export function startContactScript(order: ContactScriptOrder): ContactScriptState {
  return {
    ...order,
    phase: "waiting",
    contactSince: null,
    lastContact: null,
    contactHp: 0,
    suspended: [],
    autoAttackBefore: null,
    reported: [],
    lastReport: null,
  };
}

export function readContactScriptState(raw: unknown): ContactScriptState | null {
  const order = readContactScriptOrder(raw);
  if (!order || !isRecord(raw)) return null;
  const text = (value: unknown) => (typeof value === "string" && value ? value : null);
  return {
    ...startContactScript(order),
    ...(typeof raw.formationBefore === "string" ? { formationBefore: raw.formationBefore } : {}),
    phase: PHASES.find((phase) => phase === raw.phase) ?? "waiting",
    contactSince: text(raw.contactSince),
    lastContact: text(raw.lastContact),
    contactHp: readNumber(raw.contactHp, 0, Number.MAX_SAFE_INTEGER),
    suspended: Array.isArray(raw.suspended) ? raw.suspended as commandstate[] : [],
    autoAttackBefore: typeof raw.autoAttackBefore === "boolean" ? raw.autoAttackBefore : null,
    reported: Array.isArray(raw.reported) ? raw.reported.map(String) : [],
    lastReport: text(raw.lastReport),
  };
}

/**
 * An order given in the middle of a contact is the general's own decision
 * about it, so the script keeps out until the contact has ended.
 */
export function overruleContactScript(unit: { contactScript?: ContactScriptState | null }): void {
  const script = unit.contactScript;
  if (!script || script.phase === "waiting" || script.phase === "overruled") return;
  unit.contactScript = { ...script, phase: "overruled", suspended: [] };
}
