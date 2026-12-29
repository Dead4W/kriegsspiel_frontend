import type { world } from "@/engine/world/world.ts";
import { UnitCommandTypes } from "@/engine/units/enums/UnitCommandTypes.ts";
import {
  applyAutoEnvironment,
  hasAutoBridgeFormation,
} from "@/engine/units/autoEnvironment.ts";
import { AttackCommand, type AttackCommandState } from "@/engine/units/commands/attackCommand.ts";
import {
  incomingDirectFireByTarget,
  withReturnFireTargets,
} from "@/engine/units/autoAttackTargets.ts";
import { type MoveCommandState } from "@/engine/units/commands/moveCommand.ts"; 
import type { vec2 } from "@/engine/types.ts";
import { BaseUnit } from "@/engine/units/baseUnit.ts";
import { processAiTriggers } from "@/game/ai/processAiTriggers.ts";
import type { OutMessage } from "@/api/socket.ts";
import {
  buildMoveFramesByUnitId,
  captureUnitPositionsById,
  emitTurnStatePackets,
} from "@/engine/world/turnDirectView.ts";
import { refreshSuppressionStates } from '@/engine/units/suppression'
import { updateUnitFatigue } from '@/engine/units/fatigue'
import { isChangingFormation, queueFormationExitBeforeMoves } from '@/engine/units/formationChange'
import { hasFormationTag } from '@/engine/resourcePack/formations'
import { ROOM_SETTING_KEYS } from '@/enums/roomSettingsKeys'
import { unitType } from '@/engine/units/types'
import { isHypotheticalOpponentUnit, isPlanningTeamSpawnPointAllowed } from '@/game/planningSpawns'
import { getUnitTypeDef } from '@/engine/resourcePack/units'
import { worldTimeToMs } from '@/engine/units/hpHistory.ts'

const MAX_STEP_SECONDS = 60;
const TURN_ANIMATION_DURATION_MS = 50;

type UnitLike = ReturnType<world["units"]["list"]>[number];

type FatigueCommandSnapshot = {
  moveAbilityIds: string[]
  attackAbilityIds: string[]
  hadActiveAttack: boolean
}

function getCommandAbilityIds(command: ReturnType<UnitLike['getCommands']>[number] | undefined): string[] {
  const abilities = (command?.getState().state as { abilities?: unknown } | undefined)?.abilities
  return Array.isArray(abilities)
    ? abilities.map((ability) => String(ability)).filter(Boolean)
    : []
}

function captureFatigueCommands(unit: UnitLike): FatigueCommandSnapshot {
  const commands = unit.getCommands()
  const moveCommand = commands.find((command) =>
    command.type === UnitCommandTypes.Move && !command.isFinished(unit),
  )
  const attackCommand = commands.find((command) =>
    command.type === UnitCommandTypes.Attack && !command.isFinished(unit),
  )
  return {
    moveAbilityIds: getCommandAbilityIds(moveCommand),
    attackAbilityIds: getCommandAbilityIds(attackCommand),
    hadActiveAttack: Boolean(attackCommand),
  }
}

function setUnitAngleFromMoveVector(unit: { angle: number }, from: vec2, to: vec2) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return;

  const tau = Math.PI * 2;
  const angle = Math.atan2(dy, dx) + Math.PI / 2;
  unit.angle = ((angle % tau) + tau) % tau;
}

type UnitMoveSortKey = {
  uniqueId: string;
  orderIndex: number;
};

function getFirstMoveSortKey(unit: UnitLike): UnitMoveSortKey | null {
  const firstMoveCommand = unit
    .getCommands()
    .find((cmd) => cmd.type === UnitCommandTypes.Move && !cmd.isFinished(unit));
  if (!firstMoveCommand) return null;

  const moveState = firstMoveCommand.getState().state as MoveCommandState;
  return {
    uniqueId: moveState.uniqueId ?? "",
    orderIndex: Number.isFinite(moveState.orderIndex)
      ? moveState.orderIndex
      : Number.MAX_SAFE_INTEGER,
  };
}

function sortUnitsForTurnStep(units: UnitLike[]) {
  units.sort((a, b) => {
    const aMove = getFirstMoveSortKey(a);
    const bMove = getFirstMoveSortKey(b);

    if (aMove && !bMove) return -1;
    if (!aMove && bMove) return 1;

    if (aMove && bMove) {
      if (aMove.uniqueId !== bMove.uniqueId) {
        return aMove.uniqueId.localeCompare(bMove.uniqueId);
      }
      if (aMove.orderIndex !== bMove.orderIndex) {
        return aMove.orderIndex - bMove.orderIndex;
      }
    }

    return a.id.localeCompare(b.id);
  });
}

function getActiveColumnUnitIds(units: UnitLike[]): Set<string> {
  const moveGroups = new Map<string, Array<{ unitId: string; orderIndex: number }>>()

  for (const unit of units) {
    if (!unit.alive) continue
    const firstActiveCommand = unit.getCommands().find((command) => !command.isFinished(unit))
    if (firstActiveCommand?.type !== UnitCommandTypes.Move) continue

    const moveState = firstActiveCommand.getState().state as MoveCommandState
    if (!moveState.uniqueId || !Number.isFinite(moveState.orderIndex)) continue

    const group = moveGroups.get(moveState.uniqueId) ?? []
    group.push({ unitId: unit.id, orderIndex: moveState.orderIndex })
    moveGroups.set(moveState.uniqueId, group)
  }

  const activeColumnUnitIds = new Set<string>()
  for (const group of moveGroups.values()) {
    if (group.length < 2) continue
    if (new Set(group.map(({ orderIndex }) => orderIndex)).size !== group.length) continue
    for (const { unitId } of group) activeColumnUnitIds.add(unitId)
  }
  return activeColumnUnitIds
}

function resetInactiveColumnFormations(units: UnitLike[]) {
  const activeColumnUnitIds = getActiveColumnUnitIds(units)

  for (const unit of units) {
    if (!unit.alive || unit.getFormation() !== 'column') continue
    if (activeColumnUnitIds.has(unit.id) || hasAutoBridgeFormation(unit)) continue

    const defaultFormation = getUnitTypeDef(unit.type)?.defaultFormation ?? 'default'
    if (defaultFormation !== 'column') unit.setFormation(defaultFormation)
  }
}

function syncFormationMoveSpeedByOrder(units: UnitLike[], worldInstance: world) {
  type GroupUnit = {
    unit: UnitLike;
    moveState: MoveCommandState;
  };

  const moveGroups = new Map<string, GroupUnit[]>();
  const getWaitingColumnSpeedMultiplier = (distancePx: number, worldInstance: world): number => {
    const metersPerPixel = Math.max(0.0001, Number(worldInstance.map.metersPerPixel) || 1);
    const collisionRangeMeters = BaseUnit.COLLISION_RANGE_METERS;
    const collisionRangePx = collisionRangeMeters / metersPerPixel;
    if (distancePx <= collisionRangePx) return 1;
    const distanceMeters = distancePx * metersPerPixel;
    const multiplier = 1 - (distanceMeters - collisionRangeMeters) * 0.001;
    return Math.max(0.1, Math.min(1, multiplier));
  };

  for (const unit of units) {
    if (!unit.alive) continue;
    unit.setFormationMoveMinSpeed(null);
    unit.setColumnLagSpeedMultiplier(1);

    const firstActiveCommand = unit.getCommands().find((cmd) => !cmd.isFinished(unit));
    if (!firstActiveCommand || firstActiveCommand.type !== UnitCommandTypes.Move) continue;

    const moveState = firstActiveCommand.getState().state as MoveCommandState;
    if (!moveState.uniqueId) continue;

    const groupUnits = moveGroups.get(moveState.uniqueId);
    if (groupUnits) {
      groupUnits.push({
        unit,
        moveState,
      });
    } else {
      moveGroups.set(moveState.uniqueId, [
        {
          unit,
          moveState,
        },
      ]);
    }
  }

  for (const groupUnits of moveGroups.values()) {
    if (groupUnits.length < 2) continue;

    const minSpeed = Math.min(...groupUnits.map(({ unit }) => unit.speed));
    const unitByOrderIndex = new Map<number, GroupUnit>();

    for (const groupUnit of groupUnits) {
      const orderIndex = Number.isFinite(groupUnit.moveState.orderIndex)
        ? groupUnit.moveState.orderIndex
        : Number.MAX_SAFE_INTEGER;
      if (!unitByOrderIndex.has(orderIndex)) {
        unitByOrderIndex.set(orderIndex, groupUnit);
      }
    }

    for (const groupUnit of groupUnits) {
      let laggingMultiplier = 1;
      const currentOrderIndex = Number.isFinite(groupUnit.moveState.orderIndex)
        ? groupUnit.moveState.orderIndex
        : Number.MAX_SAFE_INTEGER;

      const prevUnit = unitByOrderIndex.get(currentOrderIndex - 1);
      if (prevUnit) {
        const distanceToPrevPx = Math.hypot(
          prevUnit.unit.pos.x - groupUnit.unit.pos.x,
          prevUnit.unit.pos.y - groupUnit.unit.pos.y,
        );
        const metersPerPixel = Math.max(0.0001, Number(worldInstance.map.metersPerPixel) || 1);
        if (distanceToPrevPx > BaseUnit.COLLISION_RANGE_METERS / metersPerPixel) {
          laggingMultiplier = 1.1;
        }
      }

      const nextUnit = unitByOrderIndex.get(currentOrderIndex + 1);
      if (nextUnit && laggingMultiplier === 1) {
        const distancePx = Math.hypot(
          nextUnit.unit.pos.x - groupUnit.unit.pos.x,
          nextUnit.unit.pos.y - groupUnit.unit.pos.y,
        );
        laggingMultiplier = getWaitingColumnSpeedMultiplier(distancePx, worldInstance);
      }

      groupUnit.unit.setFormationMoveMinSpeed(minSpeed);
      groupUnit.unit.setColumnLagSpeedMultiplier(laggingMultiplier);
    }
  }
}

function hasActiveMoveCommand(unit: UnitLike): boolean {
  return unit.getCommands().some((command) =>
    command.type === UnitCommandTypes.Move && !command.isFinished(unit),
  )
}

function recordUnitsHpHistoryAnchor(worldInstance: world) {
  const atMs = worldTimeToMs(worldInstance.time)
  for (const unit of worldInstance.units.list()) {
    unit.anchorHpHistory(atMs)
  }
}

function recordUnitsHpHistoryAfterTick(worldInstance: world) {
  const atMs = worldTimeToMs(worldInstance.time)
  for (const unit of worldInstance.units.list()) {
    unit.recordHpHistory(atMs)
  }
}

function isStandingUnit(unit: UnitLike): boolean {
  return unit.alive
    && !unit.isRetreat
    && unit.type !== unitType.MESSENGER
    && !hasActiveMoveCommand(unit)
}

function separateOverlappingStandingUnits(units: UnitLike[], worldInstance: world) {
  const metersPerPixel = Math.max(0.0001, Number(worldInstance.map.metersPerPixel) || 1)
  const collisionRange = BaseUnit.COLLISION_RANGE_METERS / metersPerPixel
  const collisionRangeSquared = collisionRange * collisionRange
  const positionStep = collisionRange + 1
  const map = worldInstance.map

  const isWaterOrRiver = (x: number, y: number) => {
    const entity = worldInstance.getObjectNavMeshEntityAt({ x, y })
    return entity === 'water' || entity === 'river'
  }
  const isFree = (unit: UnitLike, x: number, y: number) =>
    !isWaterOrRiver(x, y) && !units.some((other) => {
      if (other.id === unit.id || !other.alive || other.type === unitType.MESSENGER) return false
      const dx = other.pos.x - x
      const dy = other.pos.y - y
      return dx * dx + dy * dy <= collisionRangeSquared
    })

  for (const unit of units) {
    if (!isStandingUnit(unit)) continue

    const overlapsAnotherStandingUnit = units.some((other) =>
      other.id !== unit.id
      && isStandingUnit(other)
      && Math.hypot(other.pos.x - unit.pos.x, other.pos.y - unit.pos.y) <= collisionRange,
    )
    if (!overlapsAnotherStandingUnit) continue

    let freePosition: vec2 | null = null
    for (let ring = 1; ring <= 12 && !freePosition; ring += 1) {
      for (let side = 0; side < 16; side += 1) {
        const angle = side * Math.PI * 2 / 16
        const x = unit.pos.x + Math.cos(angle) * ring * positionStep
        const y = unit.pos.y + Math.sin(angle) * ring * positionStep
        if (x < 0 || y < 0 || x > map.width || y > map.height) continue
        if (!isHypotheticalOpponentUnit(unit) && !isPlanningTeamSpawnPointAllowed(unit.team, { x, y })) continue
        if (!isFree(unit, x, y)) continue
        freePosition = { x, y }
        break
      }
    }

    if (freePosition) unit.move(freePosition)
  }
}

/**
 * Lets follow orders put their moves in the queue. Done before the step reads
 * the queue, so these moves are treated like any other: a camp is broken first
 * and the unit still fires on its way.
 */
function updateFollowOrders(unit: UnitLike, dt: number) {
  if (unit.isRetreat) return
  const follow = unit.getCommands().find((command) => (
    command.type === UnitCommandTypes.Follow && !command.isFinished(unit)
  ))
  follow?.update(unit, dt)
}

/** An unfinished command that takes a turn; a follow order only issues moves. */
function isActiveTurnCommand(unit: UnitLike, command: ReturnType<UnitLike['getCommands']>[number]): boolean {
  return command.type !== UnitCommandTypes.Follow && !command.isFinished(unit)
}

export function processUnitCommands(worldInstance: world, dt: number) {
  const units = worldInstance.units.list();
  for (const unit of units) {
    if (!unit.alive) continue
    updateFollowOrders(unit, dt)
    queueFormationExitBeforeMoves(unit)
  }
  sortUnitsForTurnStep(units);
  resetInactiveColumnFormations(units)
  const positionsBeforeStep = new Map(units.map((unit) => [unit.id, { ...unit.pos }]))
  const fatigueCommandsBeforeStep = new Map(units.map((unit) => [unit.id, captureFatigueCommands(unit)]))

  for (const unit of units) {
    if (!unit.alive) continue;
    const commands = unit.getCommands();
    const firstActiveCommand = commands.find((cmd) => isActiveTurnCommand(unit, cmd));
    const isMovingNow = firstActiveCommand?.type === UnitCommandTypes.Move;
    applyAutoEnvironment(unit, isMovingNow ? "moving" : "standing");
  }
  syncFormationMoveSpeedByOrder(units, worldInstance);
  const incomingDirectFire = incomingDirectFireByTarget(worldInstance, units);

  for (const unit of units) {
    if (!unit.alive) continue;
    let commands = unit.getCommands();

    if (unit.autoAttack) {
      const directEnemyVision = worldInstance.units
        .getDirectView(unit)
        .filter((u) => u.team !== unit.team);
      const hasInaccuracyAttack =
        commands.filter(
          (c) =>
            c.type === UnitCommandTypes.Attack &&
            (c.getState().state as AttackCommandState).inaccuracyPoint,
        ).length > 0;

      if (!hasInaccuracyAttack) {
        commands = commands.filter((c) => c.type !== UnitCommandTypes.Attack);
        const attackCommand = new AttackCommand({
          targets: withReturnFireTargets(
            unit,
            directEnemyVision.map((u) => u.id),
            incomingDirectFire.get(unit.id),
            worldInstance,
          ),
          damageModifier: 1,
          abilities: [],
          inaccuracyPoint: null,
        });
        commands.push(attackCommand);
      }
    }

    if (commands.length === 0) continue;

    const isMoving = !isChangingFormation(unit, commands) && commands.some((command) =>
      command.type === UnitCommandTypes.Move && !command.isFinished(unit),
    );
    const cannotAttackWhileMoving =
      isMoving && hasFormationTag(unit.getEffectiveFormation(), 'cant_attack');

    // Attack targets are known now, including auto-attack refreshed this step,
    // and are not on the unit until the queue is stored after the shot.
    applyAutoEnvironment(unit, isMoving ? "moving" : "standing", commands);

    let leftDt = dt;
    const goodCommands = [];
    const postGoodCommands = [];

    for (let i = 0; i < commands.length; i++) {
      const cmd = commands[i]!;
      if (cmd.type === UnitCommandTypes.Attack && cannotAttackWhileMoving) {
        goodCommands.push(cmd);
        continue;
      }
      const moveStartPos =
        cmd.type === UnitCommandTypes.Move ? { x: unit.pos.x, y: unit.pos.y } : null;

      let isRepeat = false;
      if (cmd.type === UnitCommandTypes.Move) {
        const cmdMoveState = cmd.getState().state as MoveCommandState;
        isRepeat = cmdMoveState.isPatrol ?? false;
      }

      if (cmd.isFinished(unit)) {
        if (isRepeat) postGoodCommands.push(cmd);
        continue;
      }

      // Its moves are in the queue already and take their own turn.
      if (cmd.type === UnitCommandTypes.Follow) {
        cmd.start(unit);
        goodCommands.push(cmd);
        continue;
      }

      if ([UnitCommandTypes.Attack, UnitCommandTypes.Retreat, UnitCommandTypes.Delivery].includes(cmd.type)) {
        cmd.start(unit);
        cmd.update(unit, dt);
        if (cmd.type === UnitCommandTypes.Delivery || cmd.type === UnitCommandTypes.Retreat) {
          commands = unit.getCommands();
        }
      } else {
        if (leftDt > 0) {
          const estimate = cmd.estimate(unit);
          cmd.start(unit);
          if (estimate > leftDt) {
            cmd.update(unit, leftDt);
            leftDt = 0;
          } else {
            cmd.update(unit, estimate);
            leftDt -= estimate;
          }
        } else {
          goodCommands.push(cmd);
          continue;
        }
      }

      const isFinishedAfterUpdate = cmd.isFinished(unit);
      if (isFinishedAfterUpdate && cmd.type === UnitCommandTypes.Move && moveStartPos) {
        const moveState = cmd.getState().state as MoveCommandState;
        setUnitAngleFromMoveVector(unit, moveStartPos, moveState.target);
      }

      if (!isFinishedAfterUpdate) {
        goodCommands.push(cmd);
      } else if (isRepeat) {
        postGoodCommands.push(cmd);
      }
    }

    for (const cmd of postGoodCommands) {
      goodCommands.push(cmd);
    }

    unit.setCommands(goodCommands);
    const nextActiveCommand = goodCommands.find((cmd) => isActiveTurnCommand(unit, cmd));
    const isMovingAfterStep = nextActiveCommand?.type === UnitCommandTypes.Move;
    applyAutoEnvironment(unit, isMovingAfterStep ? "moving" : "standing");
    unit.setDirty();
  }

  if (window.ROOM_SETTINGS[ROOM_SETTING_KEYS.FATIGUE]) {
    for (const unit of units) {
      if (!unit.alive) continue
      const previousPosition = positionsBeforeStep.get(unit.id)
      const didMove = previousPosition
        ? Math.hypot(unit.pos.x - previousPosition.x, unit.pos.y - previousPosition.y) > 0.001
        : false
      const isAttacking = unit.getCommands().some((command) =>
        command.type === UnitCommandTypes.Attack && !command.isFinished(unit),
      ) || fatigueCommandsBeforeStep.get(unit.id)?.hadActiveAttack === true
      const commandSnapshot = fatigueCommandsBeforeStep.get(unit.id)
      updateUnitFatigue(unit, dt, {
        didMove,
        isAttacking,
        moveAbilityIds: commandSnapshot?.moveAbilityIds,
        attackAbilityIds: commandSnapshot?.attackAbilityIds,
      })
    }
  }

  separateOverlappingStandingUnits(units, worldInstance);
  processAiTriggers(worldInstance);
  syncFormationMoveSpeedByOrder(units, worldInstance);
  // Last, so the direct view packet that follows matches the final orders.
  refreshSuppressionStates(units);
}

export async function runTurnStep(params: {
  worldInstance: world;
  secondsToSkip: number;
  stepSeconds?: number;
  isLive: boolean;
  liveIntervalMs?: number;
  liveGameSecondsPerMinute?: number;
  shouldContinue?: () => boolean;
  onStep?: (leftSeconds: number) => void;
}) {
  const {
    worldInstance,
    secondsToSkip,
    stepSeconds,
    isLive,
    liveIntervalMs,
    liveGameSecondsPerMinute,
    shouldContinue,
    onStep,
  } = params;
  if (secondsToSkip <= 0) return 0;
  const maxStepSeconds = Math.min(
    MAX_STEP_SECONDS,
    Math.max(1, Math.floor(stepSeconds ?? MAX_STEP_SECONDS))
  );

  const deferredTurnStatePackets: OutMessage[] = [];
  emitTurnStatePackets(worldInstance, undefined, deferredTurnStatePackets);
  worldInstance.units.withNewCommandsTmp.clear();
  let runningSteps = 0;

  try {
    let leftSeconds = secondsToSkip;
    while (leftSeconds > 0 && (shouldContinue?.() ?? true)) {
      const step = Math.min(maxStepSeconds, leftSeconds);
      const stepStartUnitPositions = captureUnitPositionsById(worldInstance);
      recordUnitsHpHistoryAnchor(worldInstance);
      processUnitCommands(worldInstance, step);
      leftSeconds -= step;
      runningSteps++;
      onStep?.(leftSeconds);

      worldInstance.events.emit("changed", { reason: "unit" });
      worldInstance.skipTime(step, false);
      recordUnitsHpHistoryAfterTick(worldInstance);
      const directViewAnimationDurationMs = isLive
        ? (liveIntervalMs ?? TURN_ANIMATION_DURATION_MS) * step / secondsToSkip
        : TURN_ANIMATION_DURATION_MS * step / secondsToSkip;
      const directViewFramesByUnitId = buildMoveFramesByUnitId(
        worldInstance,
        stepStartUnitPositions,
        directViewAnimationDurationMs,
      );
      emitTurnStatePackets(
        worldInstance,
        directViewFramesByUnitId,
        deferredTurnStatePackets,
      );
      await new Promise(requestAnimationFrame);
    }

    const dirtyUnits = worldInstance.units.getDirty();
    for (const dirty of dirtyUnits) {
      worldInstance.events.emit("api", {
        type: "unit",
        data: dirty.unit,
        frames: dirty.frames.length ? dirty.frames : undefined,
      });
    }

    const removedUnits = worldInstance.units.getDirtyRemove();
    if (removedUnits.length) {
      worldInstance.events.emit("api", {
        type: "unit-remove",
        data: removedUnits,
      });
    }

    if (runningSteps > 0) {
      worldInstance.events.emit("api", {
        type: "skip_time",
        data: worldInstance.time,
        live: isLive || undefined,
        liveIntervalMs: isLive ? liveIntervalMs : undefined,
        liveGameSecondsPerMinute: isLive ? liveGameSecondsPerMinute : undefined,
      });
    }

    for (const unitId of worldInstance.units.withNewCommandsTmp) {
      worldInstance.units.withNewCommands.add(unitId);
    }

    for (const packet of deferredTurnStatePackets) {
      worldInstance.events.emit("api", packet);
    }

    worldInstance.skipTime(0, false);
    await worldInstance.events.emit("force_api", {});
    await worldInstance.events.emit("changed", { reason: "timer" });
  } finally {
    worldInstance.units.withNewCommandsTmp.clear();
  }

  return runningSteps;
}
