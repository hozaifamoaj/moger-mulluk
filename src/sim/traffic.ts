import type { PedestrianState, TrafficVehicleState } from './types';
import type { RouteMap } from './map';
import { computeRoadEdges } from './road';
import type { Rng } from './rng';
import { ROAD, SPAWN, TRAFFIC_RULES, JAM, BUS_STOP, RICKSHAW_DRIFT, MOTORCYCLE_WEAVE, CNG_CUTIN, PEDESTRIAN } from './config';

/** A fixed-size pool of inactive slots; the spawner activates/reuses them (CLAUDE.md rule 10). */
export function createTrafficPool(): TrafficVehicleState[] {
  return Array.from({ length: SPAWN.poolCapacity }, () => ({
    active: false,
    type: 'car',
    x: 0,
    y: 0,
    speed: 0,
    cruiseSpeed: 0,
    width: 0,
    length: 0,
    stopTimer: 0,
    sidewaysShift: null,
    drift: null,
    direction: 1 as const,
    lastBusStopY: null,
    nearMissGiven: false,
    contactTimer: 0,
  }));
}

interface Obstacle {
  x: number;
  y: number;
  width: number;
  length: number;
  speed: number;
}

// §5.1 rule 2: look 120px ahead of the front bumper, within the vehicle's
// own width; match the obstacle's speed (decelerating at up to 400 px/s²)
// and keep a 30px gap, stopping if the obstacle is stopped.
function findAheadObstacle(vehicle: TrafficVehicleState, candidates: readonly Obstacle[]): Obstacle | null {
  let nearest: Obstacle | null = null;
  let nearestGap = Infinity;

  for (const candidate of candidates) {
    if (candidate.y >= vehicle.y) continue; // not ahead (smaller y = ahead, toward -y)

    const lateralOverlap = Math.abs(candidate.x - vehicle.x) < vehicle.width / 2 + candidate.width / 2;
    if (!lateralOverlap) continue;

    const gap = vehicle.y - vehicle.length / 2 - (candidate.y + candidate.length / 2);
    if (gap > TRAFFIC_RULES.keepDistanceLookAhead) continue;

    if (gap < nearestGap) {
      nearestGap = gap;
      nearest = candidate;
    }
  }

  return nearest;
}

function approach(current: number, target: number, maxDelta: number): number {
  const diff = target - current;
  if (Math.abs(diff) <= maxDelta) return target;
  return current + Math.sign(diff) * maxDelta;
}

/**
 * §5.1 / §5.2: advances every active traffic vehicle one fixed step —
 * keep-distance against whatever is ahead (traffic or the player), forward
 * movement, the car/CNG sideways shift, rickshaw/motorcycle drift, the jam
 * speed cap, and bus-stop dwell. Mutates `traffic` in place (rule 10: no
 * hot-path allocation for pooled entities).
 *
 * `traffic` must already be processed in ascending-y order by the caller so
 * that "ahead" neighbours have already been finalised this step. Wrong-way
 * motorcycles (direction === -1) are a deliberate exception: per the
 * architecture note in docs/progress.md, they move in a straight line
 * toward the player and are never added to `alreadyMoved`, so they don't
 * disturb that ascending-y invariant and other traffic doesn't react to
 * them (no AI, rule 9 — only the player's own collision check sees them).
 *
 * §5.1 rule 2 / §6: pedestrians (including static waiting passengers, but
 * not overbridge users) are also keep-distance obstacles, treated as
 * stationary (speed 0) since they don't move along y.
 */
export function stepTraffic(
  traffic: TrafficVehicleState[],
  sortedAscendingByY: number[], // indices into `traffic`, ahead-first
  player: Obstacle,
  pedestrians: readonly PedestrianState[],
  dt: number,
  map: RouteMap,
  rng: Rng,
): void {
  const alreadyMoved: Obstacle[] = [];
  const maxDelta = TRAFFIC_RULES.keepDistanceMaxDecel * dt;
  const pedestrianObstacles: Obstacle[] = pedestrians
    .filter((p) => p.active && !p.usesOverbridge)
    .map((p) => ({ x: p.x, y: p.y, width: PEDESTRIAN.radius * 2, length: PEDESTRIAN.radius * 2, speed: 0 }));

  for (const index of sortedAscendingByY) {
    const vehicle = traffic[index];

    // §5.2 parked vehicles and §5.5 roadblock pieces never move, whatever is
    // ahead of them (the keep-distance rule would otherwise make them match a
    // moving vehicle's speed).
    if (vehicle.type === 'barrier' || vehicle.type === 'parked') {
      vehicle.speed = 0;
      vehicle.stopTimer = 0;
      alreadyMoved.push(vehicle);
      continue;
    }

    if (vehicle.stopTimer > 0) {
      vehicle.stopTimer = Math.max(0, vehicle.stopTimer - dt);
      vehicle.speed = 0;
      if (vehicle.direction === 1) alreadyMoved.push(vehicle);
      continue;
    }

    if (vehicle.direction === -1) {
      vehicle.speed = approach(vehicle.speed, vehicle.cruiseSpeed, maxDelta);
      const previousY = vehicle.y;
      vehicle.y += vehicle.speed * dt;
      followRoadWidth(vehicle, previousY, map, traffic, player);
      continue;
    }

    const candidates: Obstacle[] = [...alreadyMoved, player, ...pedestrianObstacles];
    const ahead = findAheadObstacle(vehicle, candidates);

    const jamCappedTarget = map.jamSpeedCapAt(vehicle.y)
      ? Math.min(vehicle.cruiseSpeed, JAM.speedCap)
      : vehicle.cruiseSpeed;
    vehicle.speed = ahead
      ? approach(vehicle.speed, Math.max(ahead.speed, 0), maxDelta)
      : approach(vehicle.speed, jamCappedTarget, maxDelta);

    let newY = vehicle.y - vehicle.speed * dt;

    if (ahead) {
      const minFrontBumperY = ahead.y + ahead.length / 2 + TRAFFIC_RULES.keepDistanceGap + vehicle.length / 2;
      if (newY < minFrontBumperY) {
        newY = minFrontBumperY;
        vehicle.speed = Math.max(0, (vehicle.y - newY) / dt);
      }
    }

    const previousY = vehicle.y;
    vehicle.y = newY;
    followRoadWidth(vehicle, previousY, map, traffic, player);
    if (!vehicle.active) continue;
    applyDrift(vehicle, dt, traffic, player, map);
    applySidewaysShift(vehicle, traffic, player, dt, map);
    maybeTriggerBusStop(vehicle, map, rng);
    keepOnCarriageway(vehicle, map);

    alreadyMoved.push(vehicle);
  }
}

// A sideways shift that began in a wider segment can finish after the road has
// narrowed (the 3-to-2-lane merge); never let it end on the divider or footpath.
function keepOnCarriageway(vehicle: TrafficVehicleState, map: RouteMap): void {
  const edges = computeRoadEdges(map.laneCountAt(vehicle.y));
  const minX = edges.footpathPlayerRightX + vehicle.width / 2;
  const maxX = edges.dividerLeftX - vehicle.width / 2;
  if (vehicle.x < minX) vehicle.x = minX;
  else if (vehicle.x > maxX) vehicle.x = maxX;
}

/**
 * When the road changes width under a vehicle (the 3-to-2-lane merge, §7.2),
 * the road edges move but the vehicle's x doesn't, which used to leave cars on
 * the footpath or divider. The vehicle moves with the left kerb, so lane
 * centres stay aligned; one now outside the carriageway (the dropped lane) is
 * snapped into the nearest remaining lane's centre.
 */
function followRoadWidth(
  vehicle: TrafficVehicleState,
  previousY: number,
  map: RouteMap,
  traffic: readonly TrafficVehicleState[],
  player: Obstacle,
): void {
  const lanes = map.laneCountAt(vehicle.y);
  if (lanes === map.laneCountAt(previousY) && !outsideCarriageway(vehicle, lanes)) return;

  const before = computeRoadEdges(map.laneCountAt(previousY));
  const after = computeRoadEdges(lanes);
  const shift = after.footpathPlayerRightX - before.footpathPlayerRightX;
  vehicle.x += shift;
  if (vehicle.drift) vehicle.drift.baseX += shift;

  if (!outsideCarriageway(vehicle, lanes) && spotIsFree(vehicle, vehicle.x, traffic, player)) return;

  // The vehicle's lane was dropped, or it landed on top of another vehicle: move it into the nearest remaining lane
  // that is actually free, never on top of another vehicle. If none is free it
  // is simply removed (it is ahead of the player, a few px past the merge).
  const nearest = Math.min(lanes - 1, Math.max(0, Math.floor((vehicle.x - after.footpathPlayerRightX) / ROAD.laneWidth)));
  const order = Array.from({ length: lanes }, (_, lane) => lane).sort((a, b) => Math.abs(a - nearest) - Math.abs(b - nearest));
  for (const lane of order) {
    const centre = after.footpathPlayerRightX + ROAD.laneWidth * (lane + 0.5);
    if (spotIsFree(vehicle, centre, traffic, player)) {
      if (vehicle.drift) vehicle.drift.baseX += centre - vehicle.x;
      vehicle.x = centre;
      return;
    }
  }
  vehicle.active = false;
}

function spotIsFree(
  vehicle: TrafficVehicleState,
  x: number,
  traffic: readonly TrafficVehicleState[],
  player: Obstacle,
): boolean {
  const gap = 2; // px: only genuine overlap counts, not the normal keep-distance gap
  const clashes = (other: Obstacle): boolean =>
    Math.abs(x - other.x) < vehicle.width / 2 + other.width / 2 &&
    Math.abs(vehicle.y - other.y) < vehicle.length / 2 + other.length / 2 + gap;

  if (clashes(player)) return false;
  for (const other of traffic) {
    if (other === vehicle || !other.active || other.direction !== 1) continue;
    if (clashes(other)) return false;
  }
  return true;
}

function outsideCarriageway(vehicle: TrafficVehicleState, lanes: number): boolean {
  const edges = computeRoadEdges(lanes);
  const slack = 0.5;
  return vehicle.x - vehicle.width / 2 < edges.footpathPlayerRightX - slack || vehicle.x + vehicle.width / 2 > edges.dividerLeftX + slack;
}

// §5.2: rickshaw ±12px/3s wave, motorcycle weave — a continuous sine drift
// around a fixed base x, independent of the one-shot sideways shift below.
function applyDrift(
  vehicle: TrafficVehicleState,
  dt: number,
  traffic: readonly TrafficVehicleState[],
  player: Obstacle,
  map: RouteMap,
): void {
  const drift = vehicle.drift;
  if (!drift) return;

  drift.phase += dt;
  const config = vehicle.type === 'rickshaw' ? RICKSHAW_DRIFT : MOTORCYCLE_WEAVE;
  const nextX = drift.baseX + config.amplitude * Math.sin((2 * Math.PI * drift.phase) / config.period);
  // The weave never steers into another vehicle: queued behind a roadblock or
  // a stopped bus, two weaving vehicles side by side would otherwise drift
  // through each other. It holds its sideways position until the way is clear.
  // (Unless it is currently off the carriageway, e.g. right after a lane merge.)
  if (spotIsFree(vehicle, nextX, traffic, player) || outsideCarriageway(vehicle, map.laneCountAt(vehicle.y))) {
    vehicle.x = nextX;
  }
}

function applySidewaysShift(
  vehicle: TrafficVehicleState,
  traffic: readonly TrafficVehicleState[],
  player: Obstacle,
  dt: number,
  map: RouteMap,
): void {
  const shift = vehicle.sidewaysShift;
  if (!shift) return;

  if (shift.progress === 0) {
    shift.remainingTriggerDistance -= Math.abs(vehicle.speed) * dt;
    if (shift.remainingTriggerDistance > 0) return;

    if (vehicle.type === 'cng') {
      // §5.2: CNG cuts into the nearest clear gap, rather than a pre-rolled one.
      const gap = pickClearGap(vehicle, CNG_CUTIN.offsets, traffic, player, map);
      if (!gap) {
        vehicle.sidewaysShift = null;
        return;
      }
      shift.side = gap.side;
      shift.magnitude = gap.magnitude;
    } else if (!clearForShift(vehicle, shift.side, shift.magnitude, traffic, player, map)) {
      vehicle.sidewaysShift = null; // §5.1 rule 3: skipped, not retried, when blocked
      return;
    }
  }

  const remaining = shift.magnitude - shift.progress;
  const move = Math.min(remaining, shift.speed * dt);
  vehicle.x += shift.side * move;
  shift.progress += move;

  if (shift.progress >= shift.magnitude) {
    vehicle.sidewaysShift = null;
  }
}

function pickClearGap(
  vehicle: TrafficVehicleState,
  offsets: readonly number[],
  traffic: readonly TrafficVehicleState[],
  player: Obstacle,
  map: RouteMap,
): { side: -1 | 1; magnitude: number } | null {
  for (const offset of offsets) {
    const side: -1 | 1 = offset < 0 ? -1 : 1;
    const magnitude = Math.abs(offset);
    if (clearForShift(vehicle, side, magnitude, traffic, player, map)) {
      return { side, magnitude };
    }
  }
  return null;
}

// §5.1 rule 3: the target space must be clear for the vehicle's length plus
// 30px front and back.
function clearForShift(
  vehicle: TrafficVehicleState,
  side: -1 | 1,
  magnitude: number,
  traffic: readonly TrafficVehicleState[],
  player: Obstacle,
  map: RouteMap,
): boolean {
  const targetX = vehicle.x + side * magnitude;

  // Never shift off the player's carriageway (onto the footpath or divider).
  const edges = computeRoadEdges(map.laneCountAt(vehicle.y));
  if (targetX - vehicle.width / 2 < edges.footpathPlayerRightX) return false;
  if (targetX + vehicle.width / 2 > edges.dividerLeftX) return false;

  const requiredHalfLength = vehicle.length / 2 + TRAFFIC_RULES.sidewaysClearanceMargin;
  const minY = vehicle.y - requiredHalfLength;
  const maxY = vehicle.y + requiredHalfLength;

  const blocks = (other: Obstacle, otherTargetX: number = other.x): boolean => {
    // A vehicle already mid lane-change counts at both its current x and the x
    // it is heading to, so two vehicles can't be sent into the same space.
    const lateralOverlap =
      Math.abs(other.x - targetX) < vehicle.width / 2 + other.width / 2 ||
      Math.abs(otherTargetX - targetX) < vehicle.width / 2 + other.width / 2;
    if (!lateralOverlap) return false;
    const otherMinY = other.y - other.length / 2;
    const otherMaxY = other.y + other.length / 2;
    return otherMinY < maxY && otherMaxY > minY;
  };

  if (blocks(player)) return false;

  for (const other of traffic) {
    if (other === vehicle || !other.active) continue;
    const moving = other.sidewaysShift;
    const heading = moving && moving.progress > 0 ? other.x + moving.side * (moving.magnitude - moving.progress) : other.x;
    if (blocks(other, heading)) return false;
  }

  return true;
}

// §5.2/§5.4: buses dwell 3–6s the first time they reach a bus-stop zone.
// `lastBusStopY` prevents re-triggering every step the bus is stopped there.
function maybeTriggerBusStop(vehicle: TrafficVehicleState, map: RouteMap, rng: Rng): void {
  if (vehicle.type !== 'bus') return;

  for (const stopY of map.busStops) {
    if (vehicle.lastBusStopY === stopY) continue;
    if (vehicle.y <= stopY) {
      vehicle.stopTimer = rng.range(BUS_STOP.minDwellSeconds, BUS_STOP.maxDwellSeconds);
      vehicle.lastBusStopY = stopY;
      return;
    }
  }
}
