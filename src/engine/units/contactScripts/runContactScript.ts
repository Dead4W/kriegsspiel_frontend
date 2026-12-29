import type { vec2 } from "@/engine/types.ts";
import type { BaseUnit } from "@/engine/units/baseUnit.ts";
import type { world } from "@/engine/world/world.ts";
import { unitType } from "@/engine/units/types.ts";
import { UnitCommandTypes } from "@/engine/units/enums/UnitCommandTypes.ts";
import { createUnitCommand } from "@/engine/units/commands";
import { MoveCommand } from "@/engine/units/commands/moveCommand.ts";
import { rebuildMoveCommandsWithRoadPath } from "@/engine/units/orderApply.ts";
import { ChangeFormationCommand } from "@/engine/units/commands/changeFormationCommand.ts";
import { keepOngoingFormationChange } from "@/engine/units/formationChange.ts";
import { getUnitFormationTypes, hasUnitTypeTag } from "@/engine/resourcePack/units.ts";
import { findWaterCrossing } from "@/engine/world/waterCrossing.ts";
import type { TriggerContext } from "@/engine/units/triggers/types.ts";
import { isPointInsideActiveZone } from "@/game/planningSpawns.ts";
import { Team } from "@/enums/teamKeys.ts";
import { reportContact } from "./report.ts";
import { ContactScriptTypes, type ContactScriptState } from "./types.ts";

/** How long nothing must be seen or felt before a contact is over. */
const CALM_MINUTES = 10;
const REPORT_PAUSE_MINUTES = 10;
/** One step back of a unit that fights its way out. */
const BOUND_METERS = 400;
const ESCAPE_METERS = 900;
const FEINT_MINUTES = 20;
/** How near a friend a supporting unit stands: past the collision range. */
const BESIDE_METERS = 80;

/** Scripts after which the unit goes on with what it had been doing. */
const RESUMING: readonly string[] = [
  ContactScriptTypes.Hold, ContactScriptTypes.Support, ContactScriptTypes.Ambush,
];

const timeMs = (value: string | null) => Date.parse(String(value ?? "").replace(" ", "T"));

class Contact {
  readonly unit: BaseUnit;
  readonly script: ContactScriptState;
  private readonly world: world;
  /** Whoever is seen, and whoever is shooting, seen or not. */
  readonly enemies: BaseUnit[];
  private readonly seen: BaseUnit[];

  constructor(private readonly ctx: TriggerContext, script: ContactScriptState) {
    this.unit = ctx.unit;
    this.world = ctx.world;
    this.script = script;
    const isThreat = (other: BaseUnit | null | undefined): other is BaseUnit => Boolean(
      other?.alive && !other.isRetreat && other.type !== unitType.MESSENGER,
    );
    this.seen = ctx.visibleEnemies.filter(isThreat);
    const shooters = (ctx.attackDamage?.attackerIds ?? [])
      .map((id) => this.world.units.get(id))
      .filter(isThreat);
    this.enemies = [...new Set([...this.seen, ...shooters])];
  }

  meters(a: vec2, b: vec2): number {
    return Math.hypot(a.x - b.x, a.y - b.y) * this.world.map.metersPerPixel;
  }

  minutesSince(time: string | null): number {
    const from = timeMs(time);
    return Number.isFinite(from) ? (this.ctx.currentGameTimeMs - from) / 60_000 : Infinity;
  }

  get now(): string {
    return this.ctx.currentGameTime;
  }

  get wasHit(): boolean {
    return this.ctx.attackDamage !== null;
  }

  get nearest(): BaseUnit | null {
    return this.enemies.reduce<BaseUnit | null>((best, enemy) => (
      !best || this.meters(this.unit.pos, enemy.pos) < this.meters(this.unit.pos, best.pos) ? enemy : best
    ), null);
  }

  get nearestMeters(): number {
    const { nearest } = this;
    return nearest ? this.meters(this.unit.pos, nearest.pos) : Infinity;
  }

  get lossShare(): number {
    return Math.max(0, this.script.contactHp - this.unit.hp) / Math.max(1, this.unit.stats.maxHp);
  }

  get isMarching(): boolean {
    return this.unit.getCommands().some((command) => (
      command.type === UnitCommandTypes.Move && !command.isFinished(this.unit)
    ));
  }

  changeFormation(next: string): void {
    const { unit } = this;
    if (!getUnitFormationTypes(unit.type).includes(next)) return;
    const commands = unit.getCommands();
    if (commands.some((command) => command.type === UnitCommandTypes.ChangeFormation)) return;
    if (unit.getFormation() !== next) {
      unit.setCommands([new ChangeFormationCommand({ newFormation: next, elapsed: 0 }), ...commands]);
    }
  }

  formUp(): void {
    const { script } = this;
    if (!script.formations) return;
    const { standing, moving, leaving } = script.formations;
    this.changeFormation(!this.isMarching ? standing : script.phase === "leaving" ? leaving : moving);
  }

  arcTarget(): vec2 | null {
    const { arc } = this.script;
    if (!arc || !this.seen.length || this.enemies.length > 2 || this.seen.length !== this.enemies.length) return null;
    const { facing, radiusMeters, offsetMeters } = arc;
    const first = this.seen[0]!.pos;
    const last = this.seen[this.seen.length - 1]!.pos;
    if (this.meters(first, last) > 200 || this.nearestMeters < radiusMeters * 0.8) return null;
    const centre = { x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 };
    const dx = centre.x - this.unit.pos.x;
    const dy = centre.y - this.unit.pos.y;
    if (dx * facing.x + dy * facing.y < 0.7 * Math.hypot(dx, dy)) return null;
    const angle = -offsetMeters / radiusMeters;
    const radius = radiusMeters / this.world.map.metersPerPixel;
    const target = {
      x: centre.x - radius * (facing.x * Math.cos(angle) - facing.y * Math.sin(angle)),
      y: centre.y - radius * (facing.x * Math.sin(angle) + facing.y * Math.cos(angle)),
    };
    if (target.x < 0 || target.x >= this.world.map.width || target.y < 0 || target.y >= this.world.map.height
      || this.meters(this.unit.pos, target) > 450 || !isPointInsideActiveZone(target)
      || findWaterCrossing(this.world, this.unit.pos, target)) return null;
    return target;
  }

  stand(): void {
    this.unit.setCommands(keepOngoingFormationChange(this.unit, []));
  }

  /** Marches there if there is a dry way inside the zone; otherwise stays. */
  march(to: vec2): boolean {
    const { unit, world: board } = this;
    const target = {
      x: Math.max(0, Math.min(board.map.width, to.x)),
      y: Math.max(0, Math.min(board.map.height, to.y)),
    };
    if (!isPointInsideActiveZone(target)) return false;
    const wouldDrown = hasUnitTypeTag(unit.type, "cant_swim")
      && findWaterCrossing(board, unit.pos, target) !== null;
    const move = new MoveCommand({
      target,
      modifier: null,
      abilities: [],
      orderIndex: 0,
      uniqueId: crypto.randomUUID(),
      isPatrol: false,
    });
    const commands = wouldDrown ? rebuildMoveCommandsWithRoadPath([move], unit) : [move];
    // One leg back means that no road was found, and the straight line is wet.
    if (wouldDrown && commands[0] === move) return false;
    unit.setCommands(keepOngoingFormationChange(unit, commands));
    return true;
  }

  /** Straight away from whoever is near, turning aside where that way is shut. */
  backOff(distanceMeters: number): boolean {
    const { unit, enemies } = this;
    let x = 0;
    let y = 0;
    for (const enemy of enemies) {
      const meters = Math.max(1, this.meters(unit.pos, enemy.pos));
      x += (unit.pos.x - enemy.pos.x) / meters ** 2;
      y += (unit.pos.y - enemy.pos.y) / meters ** 2;
    }
    if (!x && !y) return false;
    const away = Math.atan2(y, x);
    const px = distanceMeters / this.world.map.metersPerPixel;
    return [0, 0.6, -0.6, 1.2, -1.2].some((turn) => this.march({
      x: unit.pos.x + Math.cos(away + turn) * px,
      y: unit.pos.y + Math.sin(away + turn) * px,
    }));
  }

  leave(): void {
    this.script.phase = "leaving";
    const { rally } = this.script;
    const isThere = rally !== null && this.meters(this.unit.pos, rally) < BESIDE_METERS;
    if (rally && !isThere && this.march(rally)) return;
    if (!this.backOff(ESCAPE_METERS)) this.stand();
  }

  report(): void {
    const { script } = this;
    const fresh = this.seen.filter((enemy) => !script.reported.includes(enemy.id));
    if (!fresh.length || this.minutesSince(script.lastReport) < REPORT_PAUSE_MINUTES) return;
    if (!reportContact(this.world, this.unit, this.seen)) return;
    script.reported = [...script.reported, ...fresh.map((enemy) => enemy.id)];
    script.lastReport = this.now;
  }

  /** The nearest friend who is firing at somebody, within reach of help. */
  friendInNeed(): BaseUnit | null {
    const { unit, script } = this;
    let best: BaseUnit | null = null;
    let least = script.rangeMeters;
    for (const other of this.world.units.list()) {
      if (other.id === unit.id || other.team !== unit.team || !other.alive || other.isRetreat) continue;
      if (other.type === unitType.MESSENGER) continue;
      const meters = this.meters(unit.pos, other.pos);
      if (meters >= least) continue;
      const isFighting = other.getCommands().some((command) => (
        command.type === UnitCommandTypes.Attack && !command.isFinished(other)
      ));
      if (!isFighting) continue;
      best = other;
      least = meters;
    }
    return best;
  }
}

function hasContact(contact: Contact): boolean {
  const { script } = contact;
  if (script.script === ContactScriptTypes.Ambush && script.phase === "waiting") {
    return contact.wasHit || contact.nearestMeters <= script.rangeMeters;
  }
  if (script.script === ContactScriptTypes.Support && !contact.enemies.length) {
    return contact.friendInNeed() !== null;
  }
  return contact.enemies.length > 0;
}

function begin(contact: Contact): void {
  const { script, unit } = contact;
  script.phase = "engaged";
  if (script.formations) script.formationBefore = unit.getFormation();
  script.contactSince = contact.now;
  script.contactHp = unit.hp;
  script.suspended = unit.getCommands()
    .filter((command) => command.type !== UnitCommandTypes.Attack)
    .map((command) => command.getState() as ContactScriptState["suspended"][number]);
  // An ambush switched fire off when it was laid, and remembers from what.
  script.autoAttackBefore ??= unit.autoAttack;

  const quiet = script.script === ContactScriptTypes.Scout || script.script === ContactScriptTypes.Withdraw;
  unit.setAutoAttack(!quiet);
  if (quiet) contact.leave();
  else {
    contact.stand();
    const target = contact.arcTarget();
    if (target && contact.meters(unit.pos, target) > 50) contact.march(target);
  }
}

function carryOn(contact: Contact): void {
  const { script, unit } = contact;
  if (script.phase === "leaving") {
    // Chased, or met by somebody else on the way.
    if (!contact.isMarching && contact.nearestMeters < ESCAPE_METERS) contact.leave();
    return;
  }
  if (script.maxLoss < 1 && contact.lossShare > script.maxLoss) {
    contact.leave();
    return;
  }

  switch (script.script) {
    case ContactScriptTypes.Hold:
      if (script.arc && contact.isMarching && !contact.arcTarget()) contact.stand();
      return;
    case ContactScriptTypes.Feint: {
      const { nearest, nearestMeters } = contact;
      if (contact.minutesSince(script.contactSince) >= FEINT_MINUTES || nearestMeters < script.rangeMeters / 2) {
        contact.leave();
      } else if (nearest && nearestMeters > script.rangeMeters) {
        const share = 1 - script.rangeMeters / nearestMeters;
        if (!contact.isMarching) {
          contact.march({
            x: unit.pos.x + (nearest.pos.x - unit.pos.x) * share,
            y: unit.pos.y + (nearest.pos.y - unit.pos.y) * share,
          });
        }
      } else if (contact.isMarching) {
        contact.stand();
      }
      return;
    }
    case ContactScriptTypes.Delay: {
      if (contact.isMarching || contact.nearestMeters >= script.rangeMeters) return;
      const { rally } = script;
      const left = rally ? contact.meters(unit.pos, rally) : 0;
      if (rally && left > BESIDE_METERS) {
        const share = Math.min(1, BOUND_METERS / left);
        const step = {
          x: unit.pos.x + (rally.x - unit.pos.x) * share,
          y: unit.pos.y + (rally.y - unit.pos.y) * share,
        };
        if (contact.march(step)) return;
      }
      if (!rally) contact.backOff(BOUND_METERS);
      return;
    }
    case ContactScriptTypes.Support: {
      // Whoever has an enemy of his own in range helps by shooting him.
      if (contact.enemies.length || contact.isMarching) return;
      const friend = contact.friendInNeed();
      if (!friend) return;
      const meters = contact.meters(unit.pos, friend.pos);
      if (meters <= BESIDE_METERS * 1.5) return;
      const share = 1 - BESIDE_METERS / meters;
      contact.march({
        x: unit.pos.x + (friend.pos.x - unit.pos.x) * share,
        y: unit.pos.y + (friend.pos.y - unit.pos.y) * share,
      });
      return;
    }
    default:
  }
}

function finish(contact: Contact): void {
  const { script, unit } = contact;
  const wasOverruled = script.phase === "overruled";
  if (script.autoAttackBefore != null) unit.setAutoAttack(script.autoAttackBefore);
  script.autoAttackBefore = null;
  if (!wasOverruled && RESUMING.includes(script.script) && script.suspended.length) {
    unit.setCommands(keepOngoingFormationChange(
      unit,
      script.suspended.map((command) => createUnitCommand(command)),
    ));
    if (script.formationBefore && contact.isMarching) contact.changeFormation(script.formationBefore);
  }
  delete script.formationBefore;
  script.phase = "waiting";
  script.suspended = [];
  script.contactSince = null;
  script.lastContact = null;
}

/** An ambush lies with its fire held until somebody walks into it. */
function lieInWait(contact: Contact): void {
  const { script, unit } = contact;
  if (script.script !== ContactScriptTypes.Ambush || script.phase !== "waiting") return;
  if (script.autoAttackBefore != null) return;
  script.autoAttackBefore = unit.autoAttack;
  unit.setAutoAttack(false);
}

/**
 * Back under its general's eye, a unit is his to command again: it fires as it
 * did before, keeps the way it was going, and waits to be told.
 */
function handBack(contact: Contact): void {
  contact.script.suspended = [];
  finish(contact);
}

/** Whether a script answers for this unit when it meets somebody. */
export function hasContactScript(unit: BaseUnit): boolean {
  return unit.scripted && unit.contactScript !== null;
}

/**
 * One minute of a unit acting on its script. Runs where the board is held and
 * nowhere else: a player's own copy of the board must not decide it. A unit its
 * general can reach is left to him, and the script waits until he cannot.
 */
export function runContactScript(ctx: TriggerContext): void {
  const { unit } = ctx;
  if (window.PLAYER?.team !== Team.ADMIN) return;
  if (!unit.scripted || !unit.contactScript) return;

  const script: ContactScriptState = { ...unit.contactScript };
  const contact = new Contact(ctx, script);
  if (unit.directView) {
    if (script.phase === "waiting" && script.autoAttackBefore == null) return;
    handBack(contact);
    unit.contactScript = script;
    unit.setDirty();
    return;
  }

  lieInWait(contact);
  if (script.autoAttackBefore !== unit.contactScript.autoAttackBefore) {
    unit.contactScript = script;
    unit.setDirty();
  }
  const inContact = hasContact(contact);
  if (!inContact && script.phase === "waiting") return;

  if (inContact) {
    script.lastContact = ctx.currentGameTime;
    if (script.phase === "waiting") begin(contact);
    if (script.phase !== "overruled") {
      contact.report();
      carryOn(contact);
      contact.formUp();
    }
  } else {
    if (script.phase === "engaged" && script.arc && contact.isMarching) contact.stand();
    if (script.phase === "engaged" || script.phase === "leaving") contact.formUp();
    if (contact.minutesSince(script.lastContact) >= CALM_MINUTES) finish(contact);
  }
  unit.contactScript = script;
  unit.setDirty();
}
