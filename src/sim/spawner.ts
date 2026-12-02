import type { TrafficVehicleState, TrafficVehicleConfig } from './types';
import type { Rng } from './rng';
import type { RouteMap, SpawnableTrafficType } from './map';
import {
  SPAWN,
  TRAFFIC,
  TRAFFIC_RULES,
  CAR_SIDEWAYS_SHIFT,
  CNG_CUTIN,
  RICKSHAW_CLUSTER,
  RICKSHAW_DRIFT,
  MOTORCYCLE_WEAVE,
  MOTORCYCLE_WRONG_WAY,
  ROAD,
  HEAT,
} from './config';
import { computeRoadEdges } from './road';

interface PlayerLike {
  x: number;
  y: number;
  width: number;
  length: number;
}

const SPAWN_ATTEMPTS = 20;

/** §5.1 rule 5: despawn once well behind the player, returning the slot to the pool. */
export function despawnBehindPlayer(traffic: TrafficVehicleState[], playerY: number): void {
  for (const vehicle of traffic) {
    if (vehicle.active && vehicle.y - playerY > SPAWN.behindPlayerDespawnDistance) {
      vehicle.active = false;
    }
    // Vehicles that have driven far ahead are recycled so the pool refills
    // (otherwise a stopped player sees an empty road). Parked vehicles and
    // barriers stay where the map put them.
    else if (
      vehicle.active &&
      vehicle.type !== 'parked' &&
      vehicle.type !== 'barrier' &&
      playerY - vehicle.y > SPAWN.aheadDespawnDistance
    ) {
      vehicle.active = false;
    }
  }
}

/**
 * §7.3: map-placed parked vehicles are activated once, deterministically
 * (no RNG), at Sim construction — before any RNG-driven spawning fills the
 * rest of the pool.
 */
export function placeParkedVehicles(traffic: TrafficVehicleState[], map: RouteMap): void {
  let index = 0;
  for (const parked of map.parkedVehicles) {
    while (index < traffic.length && traffic[index].active) index++;
    if (index >= traffic.length) return; // pool exhausted; skip the rest

    const slot = traffic[index];
    slot.active = true;
    slot.type = 'parked';
    slot.x = parked.x;
    slot.y = parked.y;
    slot.speed = 0;
    slot.cruiseSpeed = 0;
    slot.width = parked.width;
    slot.length = parked.length;
    slot.stopTimer = 0;
    slot.sidewaysShift = null;
    slot.drift = null;
    slot.direction = 1;
    slot.lastBusStopY = null;
    slot.nearMissGiven = false;
    slot.contactTimer = 0;
    index++;
  }
}

/**
 * §5.3: tops up the pool to the local segment's density target, spawning
 * just beyond the visible window ahead of the player so nothing pops into
 * view, using the seeded RNG for type (per the segment's spawn table),
 * lateral position and speed. §5.1 rule 4: retries on overlap; skips the
 * attempt this call if no clear spot is found within the attempt budget.
 */
export function spawnTraffic(traffic: TrafficVehicleState[], rng: Rng, player: PlayerLike, map: RouteMap): void {
  fillSlots(traffic, rng, player, map, () => player.y - rng.range(SPAWN.offscreenSpawnDistance, SPAWN.aheadOfPlayerDistance));
}

/**
 * Used once at Sim construction to spread the first batch across the whole
 * ahead-of-player window (not just off-screen), so the road isn't empty at
 * the start of a run.
 */
export function fillInitialTraffic(traffic: TrafficVehicleState[], rng: Rng, player: PlayerLike, map: RouteMap): void {
  fillSlots(traffic, rng, player, map, () => player.y - rng.range(SPAWN.startClearDistance, SPAWN.aheadOfPlayerDistance));
}

/**
 * Feedback fix: easy start, then harder. Fraction of the segment's target
 * traffic count wanted at `progress` px into the route.
 */
export function densityRamp(progress: number): number {
  const t = Math.min(1, Math.max(0, progress / SPAWN.rampDistance));
  return SPAWN.rampStartFraction + (1 - SPAWN.rampStartFraction) * t;
}

/**
 * Feedback fix: traffic behind the player. Tops up the behind-the-player
 * population (off-screen, so nothing pops in) to a fraction of the segment's
 * target. These vehicles follow the same fixed rules as any other traffic and
 * keep their distance from the player's car like any vehicle ahead of them.
 */
export function spawnTrafficBehind(
  traffic: TrafficVehicleState[],
  rng: Rng,
  player: PlayerLike,
  map: RouteMap,
  minDistance: number = SPAWN.behindSpawnMinDistance,
  maxDistance: number = SPAWN.behindSpawnMaxDistance,
): void {
  const behindCount = traffic.reduce((n, v) => n + (v.active && v.y > player.y && countsTowardDensity(v.type) ? 1 : 0), 0);
  const target = Math.round(
    map.targetActiveCountAt(player.y) *
      Math.max(SPAWN.behindRampFloor, densityRamp(map.totalLength - player.y)) *
      SPAWN.behindDensityFraction,
  );
  // Behind the start line the road simply continues (it is drawn there too), so the
  // start isn't an empty road once you stop.
  spawnUnits(
    traffic,
    rng,
    player,
    map,
    () => player.y + rng.range(minDistance, maxDistance),
    target - behindCount,
    null,
  );
}

function fillSlots(
  traffic: TrafficVehicleState[],
  rng: Rng,
  player: PlayerLike,
  map: RouteMap,
  pickY: () => number,
): void {
  // Only vehicles ahead of the player count here; the behind-the-player ones have their own target.
  const activeCount = traffic.reduce(
    (n, v) => n + (v.active && v.y <= player.y && countsTowardDensity(v.type) ? 1 : 0),
    0,
  );
  const toSpawn = Math.round(map.targetActiveCountAt(player.y) * densityRamp(map.totalLength - player.y)) - activeCount;
  spawnUnits(traffic, rng, player, map, pickY, toSpawn, null);
}

// Parked vehicles, police cars and roadblock pieces are not part of the
// segment's density target (police: §5.5 adds them on top of it).
function countsTowardDensity(type: TrafficVehicleState['type']): boolean {
  return type !== 'parked' && type !== 'police' && type !== 'barrier';
}

/**
 * §5.5: tops up police cars to the count for the current heat level, spawning
 * ahead of the player exactly like other traffic. Draws no random numbers
 * when nothing needs spawning, so heat 0 leaves every seed unchanged.
 */
export function spawnPolice(
  traffic: TrafficVehicleState[],
  rng: Rng,
  player: PlayerLike,
  map: RouteMap,
  heatLevel: number,
): void {
  const target = HEAT.policeCount[Math.min(Math.max(heatLevel, 0), HEAT.maxLevel)];
  const active = traffic.reduce((n, v) => n + (v.active && v.type === 'police' ? 1 : 0), 0);
  spawnUnits(
    traffic,
    rng,
    player,
    map,
    () => player.y - rng.range(SPAWN.offscreenSpawnDistance, SPAWN.aheadOfPlayerDistance),
    target - active,
    'police',
  );
}

function spawnUnits(
  traffic: TrafficVehicleState[],
  rng: Rng,
  player: PlayerLike,
  map: RouteMap,
  pickY: () => number,
  count: number,
  forcedType: 'police' | null,
): void {
  let toSpawn = count;
  if (toSpawn <= 0) return;

  const freeSlots = traffic.filter((v) => !v.active);
  let slotIndex = 0;

  while (toSpawn > 0 && slotIndex < freeSlots.length) {
    const spawned = trySpawnGroup(freeSlots, slotIndex, traffic, rng, player, map, pickY, forcedType);
    if (spawned > 0) {
      slotIndex += spawned;
      toSpawn -= spawned;
    } else {
      slotIndex += 1;
    }
  }
}

/**
 * Attempts to place one spawn "unit" starting at `freeSlots[startIndex]`: a
 * single vehicle for most types, or a rickshaw cluster (§5.2) consuming
 * several consecutive free slots. Returns how many slots were filled, or 0
 * if no clear space was found within the attempt budget.
 */
function trySpawnGroup(
  freeSlots: readonly TrafficVehicleState[],
  startIndex: number,
  traffic: readonly TrafficVehicleState[],
  rng: Rng,
  player: PlayerLike,
  map: RouteMap,
  pickY: () => number,
  forcedType: 'police' | null,
): number {
  for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
    const y = pickY();
    const type = forcedType ?? pickType(map.spawnTableAt(y), rng);
    if (!type) continue;

    const clusterSize =
      type === 'rickshaw'
        ? Math.min(rng.int(RICKSHAW_CLUSTER.minSize, RICKSHAW_CLUSTER.maxSize), freeSlots.length - startIndex)
        : 1;
    if (clusterSize < 1) continue;

    const config = TRAFFIC[type];
    const edges = computeRoadEdges(map.laneCountAt(y));
    // Feedback fix: spawn in a lane centre, never on a lane line, and always
    // leave at least one lane open in the window around the new vehicle.
    const lanes = map.laneCountAt(y);
    const laneIndex = rng.int(0, lanes - 1);

    // Each cluster member is placed against the road width at its own y, so a
    // cluster straddling the 3-to-2-lane merge never ends up on a kerb.
    const positions = Array.from({ length: clusterSize }, (_, i) => {
      const memberY = y + i * (config.length + RICKSHAW_CLUSTER.spacing);
      const memberLanes = map.laneCountAt(memberY);
      const memberEdges = computeRoadEdges(memberLanes);
      return {
        x: memberEdges.footpathPlayerRightX + ROAD.laneWidth * (Math.min(laneIndex, memberLanes - 1) + 0.5),
        y: memberY,
      };
    });

    const blocked = positions.some(
      (p) =>
        overlapsAny(p.x, p.y, config.width, config.length, traffic, player) ||
        closesAllLanes(p.x, p.y, config.length, traffic, edges.footpathPlayerRightX, lanes),
    );
    if (blocked) continue;

    const wrongWay = type === 'motorcycle' && map.wrongWayZoneAt(y);

    for (let i = 0; i < clusterSize; i++) {
      activateSlot(freeSlots[startIndex + i], type, positions[i].x, positions[i].y, config, rng, wrongWay);
    }
    return clusterSize;
  }

  return 0;
}

/** Weighted-by-count pick over a segment's spawn table; null if the table is empty. */
function pickType(
  table: readonly { type: SpawnableTrafficType; count: number }[],
  rng: Rng,
): SpawnableTrafficType | null {
  if (table.length === 0) return null;

  const total = table.reduce((sum, entry) => sum + entry.count, 0);
  let roll = rng.next() * total;
  for (const entry of table) {
    roll -= entry.count;
    if (roll <= 0) return entry.type;
  }
  return table[table.length - 1].type;
}

function activateSlot(
  slot: TrafficVehicleState,
  type: SpawnableTrafficType | 'police',
  x: number,
  y: number,
  config: TrafficVehicleConfig,
  rng: Rng,
  wrongWay: boolean,
): void {
  slot.active = true;
  slot.type = type;
  slot.x = x;
  slot.y = y;
  slot.width = config.width;
  slot.length = config.length;
  slot.stopTimer = 0;
  slot.nearMissGiven = false;
  slot.contactTimer = 0;
  slot.lastBusStopY = null;
  slot.direction = wrongWay ? -1 : 1;

  if (wrongWay) {
    slot.speed = MOTORCYCLE_WRONG_WAY.speed;
    slot.cruiseSpeed = MOTORCYCLE_WRONG_WAY.speed;
  } else {
    slot.speed = rng.range(config.speedMin, config.speedMax);
    slot.cruiseSpeed = slot.speed;
  }

  slot.drift =
    !wrongWay && (type === 'rickshaw' || type === 'motorcycle')
      ? { baseX: x, phase: rng.range(0, type === 'rickshaw' ? RICKSHAW_DRIFT.period : MOTORCYCLE_WEAVE.period) }
      : null;

  slot.sidewaysShift =
    type === 'car'
      ? {
          remainingTriggerDistance: rng.range(
            CAR_SIDEWAYS_SHIFT.minTriggerDistance,
            CAR_SIDEWAYS_SHIFT.maxTriggerDistance,
          ),
          magnitude: rng.range(CAR_SIDEWAYS_SHIFT.minMagnitude, CAR_SIDEWAYS_SHIFT.maxMagnitude),
          side: rng.chance(0.5) ? 1 : -1,
          progress: 0,
          speed: TRAFFIC_RULES.sidewaysMoveSpeed,
        }
      : type === 'cng'
        ? {
            // Side/magnitude are placeholders: §5.2 CNG cut-in resolves the
            // real gap at trigger time (see traffic.ts's pickClearGap).
            remainingTriggerDistance: rng.range(CNG_CUTIN.minTriggerDistance, CNG_CUTIN.maxTriggerDistance),
            magnitude: 0,
            side: 1,
            progress: 0,
            speed: TRAFFIC_RULES.sidewaysMoveSpeed,
          }
        : null;
}

// §5.1 rule 4: never overlap another traffic vehicle when spawning. A small
// buffer (the keep-distance gap) avoids an immediate hard speed-match clamp
// on the very next step.
function overlapsAny(
  x: number,
  y: number,
  width: number,
  length: number,
  traffic: readonly TrafficVehicleState[],
  player: PlayerLike,
): boolean {
  const buffer = TRAFFIC_RULES.keepDistanceGap;
  const overlaps = (ox: number, oy: number, ow: number, ol: number): boolean =>
    Math.abs(x - ox) < width / 2 + ow / 2 + buffer && Math.abs(y - oy) < length / 2 + ol / 2 + buffer;

  if (overlaps(player.x, player.y, player.width, player.length)) return true;

  for (const other of traffic) {
    if (!other.active) continue;
    if (overlaps(other.x, other.y, other.width, other.length)) return true;
  }

  return false;
}

function laneOf(x: number, leftX: number, lanes: number): number {
  return Math.min(lanes - 1, Math.max(0, Math.floor((x - leftX) / ROAD.laneWidth)));
}

// Feedback fix: true if placing a vehicle at (x, y) would leave every lane
// occupied somewhere in the SPAWN.passableWindow around it — i.e. a wall the
// player couldn't drive through.
function closesAllLanes(
  x: number,
  y: number,
  length: number,
  traffic: readonly TrafficVehicleState[],
  leftX: number,
  lanes: number,
): boolean {
  let occupied = 1 << laneOf(x, leftX, lanes);
  for (const other of traffic) {
    if (!other.active || other.direction !== 1) continue;
    if (Math.abs(other.y - y) > SPAWN.passableWindow + length / 2 + other.length / 2) continue;
    occupied |= 1 << laneOf(other.x, leftX, lanes);
  }
  return occupied === (1 << lanes) - 1;
}
