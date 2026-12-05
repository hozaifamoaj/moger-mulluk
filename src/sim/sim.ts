import type { Input, PedestrianState, PlayableVehicleId, SimEvent, SimState, TrafficVehicleState } from './types';
import type { RouteMap } from './map';
import { HEAT, JAM, ROAD, RUN, SPAWN, TRAFFIC_RULES, VEHICLES } from './config';
import { stepVehicle, applyHealthPenalty, applyHealthRegen } from './vehicle';
import {
  resolveRoadContact,
  resolveVehicleCollisions,
  detectNearMisses,
  detectFine,
  detectPedestrianHit,
} from './collision';
import { computeRoadEdges } from './road';
import { createDefaultTestMap } from './map';
import { createTrafficPool, stepTraffic } from './traffic';
import { createPedestrianPool, placeWaitingPassengers, spawnPedestrians, stepPedestrians } from './pedestrian';
import { stepHorn } from './horn';
import { despawnBehindPlayer, fillInitialTraffic, placeParkedVehicles, spawnPolice, spawnTraffic, spawnTrafficBehind } from './spawner';
import { trySpawnRoadblock } from './roadblock';
import { createHeatState, heatPenaltyForPeak, stepHeat } from './heat';
import { createComboState, stepCombo } from './combo';
import { checkFail, checkFinish } from './run';
import { finishBonus, scoreForEvent, starsForScore } from './scoring';
import { Rng } from './rng';

/**
 * Top-level simulation. Owns all sim state and advances it only through
 * `step(dt, input)` at a fixed timestep (§12.4). Presentation code reads
 * `state` and reacts to the events `step` returns; it never mutates state
 * directly (CLAUDE.md rule 8).
 */
export class Sim {
  private readonly _seed: number;
  private readonly _rng: Rng;
  // Mutable pool, same array identity as `_state.traffic` (exposed as
  // `readonly`); traffic/spawner/collision code mutates slots in place
  // rather than reallocating (rule 10).
  private readonly _traffic: TrafficVehicleState[];
  private readonly _pedestrians: PedestrianState[];
  private readonly _pedestrianSpawnTimers: number[];
  private readonly _map: RouteMap;
  private readonly _config: (typeof VEHICLES)[PlayableVehicleId];
  private readonly _startY: number;
  private _state: SimState;

  constructor(
    seed: number,
    map: RouteMap = createDefaultTestMap(),
    startY: number = map.totalLength - ROAD.startPadding,
    vehicleId: PlayableVehicleId = 'car',
  ) {
    this._seed = seed;
    this._rng = new Rng(seed);
    this._map = map;
    this._startY = startY;
    this._config = VEHICLES[vehicleId];

    const edges = computeRoadEdges(map.laneCountAt(startY));
    const startX = (edges.footpathPlayerRightX + edges.dividerLeftX) / 2;

    this._traffic = createTrafficPool();
    placeParkedVehicles(this._traffic, map);
    fillInitialTraffic(
      this._traffic,
      this._rng,
      { x: startX, y: startY, width: this._config.width, length: this._config.length },
      map,
    );
    spawnTrafficBehind(
      this._traffic,
      this._rng,
      { x: startX, y: startY, width: this._config.width, length: this._config.length },
      map,
      SPAWN.behindStartMinDistance,
      SPAWN.behindStartMaxDistance,
    );

    this._pedestrians = createPedestrianPool();
    placeWaitingPassengers(this._pedestrians, map);
    this._pedestrianSpawnTimers = new Array(map.crossings.length).fill(0);

    this._state = {
      stepCount: 0,
      elapsedSeconds: 0,
      player: {
        x: startX,
        y: startY,
        heading: 0,
        speed: 0,
        health: this._config.health,
        kerbCooldown: 0,
        fineActive: false,
        reverseHold: 0,
      },
      traffic: this._traffic,
      pedestrians: this._pedestrians,
      invulnerability: 0,
      nearMissCount: 0,
      hornCooldown: 0,
      score: 0,
      collisionCount: 0,
      fineCount: 0,
      runStatus: 'playing',
      failReason: null,
      stars: 0,
      timerFrozen: false,
      secondsSinceDamage: 0,
      heat: createHeatState(),
      heatPenalty: 0,
      combo: createComboState(),
    };
  }

  get seed(): number {
    return this._seed;
  }

  get state(): Readonly<SimState> {
    return this._state;
  }

  step(dt: number, input: Input): SimEvent[] {
    // §3.1/§3.5: once the run has ended, freeze state and stop emitting
    // events — the presentation layer is expected to stop calling `step`
    // once it sees a 'finish'/'fail' event and move to the Results screen,
    // but this guard keeps replays/tests safe if it's called anyway.
    if (this._state.runStatus !== 'playing') return [];

    const effectiveConfig = applyHealthPenalty(this._config, this._state.player.health);
    const steppedPlayer = stepVehicle(this._state.player, input, effectiveConfig, dt);
    // The road has a start edge: reversing stops at the wall instead of
    // driving off into the void behind the start line.
    const startWallY = this._startY + ROAD.startPadding - this._config.length / 2;
    let movedPlayer =
      steppedPlayer.y > startWallY
        ? { ...steppedPlayer, y: startWallY, speed: Math.max(0, steppedPlayer.speed) }
        : steppedPlayer;

    // ...and an end edge: the car can't drive past the finish line into empty
    // space. Arriving faster than the finish speed limit is a crash.
    const endWallY = this._config.length / 2;
    const endWallEvents: SimEvent[] = [];
    if (movedPlayer.y < endWallY) {
      const hitHard = steppedPlayer.speed > RUN.finish.maxSpeed;
      const healthLost = hitHard ? Math.min(movedPlayer.health, RUN.endWallHealthLoss) : 0;
      movedPlayer = { ...movedPlayer, y: endWallY, speed: 0, health: movedPlayer.health - healthLost };
      if (hitHard) endWallEvents.push({ type: 'kerbContact', healthLost });
    }
    const { state: playerAfterRoad, events: roadEvents } = resolveRoadContact(
      movedPlayer,
      this._config,
      dt,
      this._map,
    );

    const { hornCooldown, events: hornEvents } = stepHorn(
      input,
      this._state.hornCooldown,
      { x: playerAfterRoad.x, y: playerAfterRoad.y },
      this._traffic,
      this._pedestrians,
      this._map,
      dt,
    );

    const activeIndices: number[] = [];
    for (let i = 0; i < this._traffic.length; i++) {
      if (this._traffic[i].active) activeIndices.push(i);
    }
    activeIndices.sort((a, b) => this._traffic[a].y - this._traffic[b].y);

    stepTraffic(
      this._traffic,
      activeIndices,
      { x: playerAfterRoad.x, y: playerAfterRoad.y, width: this._config.width, length: this._config.length, speed: playerAfterRoad.speed },
      this._pedestrians,
      dt,
      this._map,
      this._rng,
    );

    stepPedestrians(this._pedestrians, dt);

    const {
      state: playerAfterCollision,
      invulnerability,
      events: collisionEvents,
    } = resolveVehicleCollisions(playerAfterRoad, this._traffic, this._state.invulnerability, this._config, dt);

    const { nearMissCount, events: nearMissEvents } = detectNearMisses(
      playerAfterCollision,
      this._traffic,
      this._config,
      this._state.nearMissCount,
    );

    // §3.6: fines use the heat level in force before this step's own heat, and
    // are limited to one every HEAT.fineMinGapSeconds.
    const heatBefore = this._state.heat;
    const { fineActive, outsideZoneViolation, events: fineEvents } = detectFine(
      playerAfterCollision,
      this._config,
      this._map,
      heatBefore.level,
      heatBefore.secondsSinceFine >= HEAT.fineMinGapSeconds,
    );
    const playerBeforeRegen = { ...playerAfterCollision, fineActive };

    // Feedback: a long crash-free stretch slowly repairs the vehicle.
    const regen = applyHealthRegen(
      playerBeforeRegen.health,
      this._config.health,
      this._state.secondsSinceDamage,
      playerBeforeRegen.speed,
      playerBeforeRegen.health < this._state.player.health,
      dt,
    );
    const playerAfterFine = { ...playerBeforeRegen, health: regen.health };

    const { events: pedestrianHitEvents } = detectPedestrianHit(playerAfterFine, this._pedestrians, this._config);

    // §3.6: heat from this step's collisions, fines, outside-zone driving and horn spam.
    const hornUsedThisStep = hornEvents.some((event) => event.type === 'hornUsed');
    const heatStep = stepHeat(heatBefore, {
      dt,
      events: [...collisionEvents, ...fineEvents],
      outsideZoneViolation,
      hornPressedDuringCooldown: input.horn && !heatBefore.hornHeld && !hornUsedThisStep && hornCooldown > 0,
      fineIssued: fineEvents.length > 0,
      horn: input.horn,
    });
    let heat = heatStep.heat;

    despawnBehindPlayer(this._traffic, playerAfterFine.y);
    const spawnPlayer = {
      x: playerAfterFine.x,
      y: playerAfterFine.y,
      width: this._config.width,
      length: this._config.length,
    };
    spawnTraffic(this._traffic, this._rng, spawnPlayer, this._map);
    spawnTrafficBehind(this._traffic, this._rng, spawnPlayer, this._map);
    // §5.5: police and roadblocks scale with heat; nothing is drawn at heat 0.
    spawnPolice(this._traffic, this._rng, spawnPlayer, this._map, heat.level);
    const roadblockEvents: SimEvent[] = [];
    if (trySpawnRoadblock(this._traffic, this._rng, this._map, playerAfterFine.y, heat.level, heat.secondsSinceRoadblock)) {
      heat = { ...heat, secondsSinceRoadblock: 0 };
      roadblockEvents.push({ type: 'roadblockSpawned', healthLost: 0 });
    }
    spawnPedestrians(this._pedestrians, this._rng, this._map, this._pedestrianSpawnTimers, dt);

    // Feedback fix: stuck behind a vehicle in a jam zone freezes the timer.
    const timerFrozen = JAM.freezeTimerWhenBlocked && this.isBlockedInJam(playerAfterFine);
    const elapsedSeconds = this._state.elapsedSeconds + (timerFrozen ? 0 : dt) + heatStep.timePenalty;
    const scoredEvents = [...collisionEvents, ...nearMissEvents, ...fineEvents];
    const comboStep = stepCombo(this._state.combo, scoredEvents, dt);
    const scoreDelta =
      scoredEvents.reduce((sum, event) => sum + scoreForEvent(event, heatBefore.level), 0) + comboStep.bonusPoints;
    const collisionCount =
      this._state.collisionCount + collisionEvents.filter((event) => event.collisionClass !== undefined).length;
    const fineCount = this._state.fineCount + fineEvents.length;

    const pedestrianHitThisStep = pedestrianHitEvents.length > 0;
    const failReason = checkFail(playerAfterFine, elapsedSeconds, pedestrianHitThisStep);
    const finished = failReason === null && checkFinish(playerAfterFine);

    const runStatus = failReason !== null ? 'failed' : finished ? 'finished' : 'playing';
    // §9: the heat penalty (peak level) is taken once, at the finish, before stars.
    const heatPenalty = finished ? heatPenaltyForPeak(heat.peakLevel) : 0;
    const score = this._state.score + scoreDelta + (finished ? finishBonus(elapsedSeconds) - heatPenalty : 0);
    const stars = finished ? starsForScore(score) : 0;

    const runEvents: SimEvent[] = [];
    if (finished) runEvents.push({ type: 'finish', healthLost: 0 });
    if (failReason !== null) runEvents.push({ type: 'fail', healthLost: 0, failReason });

    this._state = {
      stepCount: this._state.stepCount + 1,
      elapsedSeconds,
      player: playerAfterFine,
      traffic: this._traffic,
      pedestrians: this._pedestrians,
      invulnerability,
      nearMissCount,
      hornCooldown,
      score,
      collisionCount,
      fineCount,
      runStatus,
      failReason,
      stars,
      timerFrozen,
      secondsSinceDamage: regen.secondsSinceDamage,
      heat,
      heatPenalty,
      combo: comboStep.combo,
    };

    return [
      ...roadEvents,
      ...endWallEvents,
      ...hornEvents,
      ...collisionEvents,
      ...nearMissEvents,
      ...fineEvents,
      ...comboStep.events,
      ...heatStep.events,
      ...roadblockEvents,
      ...pedestrianHitEvents,
      ...runEvents,
    ];
  }

  // True when the player is (almost) stopped inside a jam zone with a vehicle
  // directly ahead, so the jam rather than the player is what's holding them.
  private isBlockedInJam(player: { x: number; y: number; speed: number }): boolean {
    if (!this._map.jamSpeedCapAt(player.y)) return false;
    if (Math.abs(player.speed) > JAM.blockedSpeed) return false;

    for (const vehicle of this._traffic) {
      if (!vehicle.active || vehicle.y >= player.y) continue;
      const gap = player.y - this._config.length / 2 - (vehicle.y + vehicle.length / 2);
      if (gap > JAM.blockedLookAhead) continue;
      if (Math.abs(vehicle.x - player.x) < this._config.width / 2 + vehicle.width / 2 + TRAFFIC_RULES.sidewaysClearanceMargin) return true;
    }
    return false;
  }
}
