import { describe, expect, it } from 'vitest';
import { createTrafficPool } from '../../src/sim/traffic';
import { densityRamp, despawnBehindPlayer, fillInitialTraffic, spawnTraffic, spawnTrafficBehind } from '../../src/sim/spawner';
import { Rng } from '../../src/sim/rng';
import { SPAWN, VEHICLES, MOTORCYCLE_WRONG_WAY } from '../../src/sim/config';
import { computeRoadEdges } from '../../src/sim/road';
import { createDefaultTestMap, RouteMap } from '../../src/sim/map';
import type { TrafficVehicleState } from '../../src/sim/types';

const player = { x: 0, y: 0, width: VEHICLES.car.width, length: VEHICLES.car.length };
const map = createDefaultTestMap();
const targetActiveCount = map.targetActiveCountAt(player.y);

function rectsOverlap(
  a: { x: number; y: number; width: number; length: number },
  b: { x: number; y: number; width: number; length: number },
): boolean {
  return Math.abs(a.x - b.x) < a.width / 2 + b.width / 2 && Math.abs(a.y - b.y) < a.length / 2 + b.length / 2;
}

describe('despawnBehindPlayer', () => {
  it('deactivates vehicles once far enough behind the player, leaves closer ones active', () => {
    const far: TrafficVehicleState = {
      active: true,
      type: 'car',
      x: 0,
      y: SPAWN.behindPlayerDespawnDistance + 1,
      speed: 0,
      cruiseSpeed: 0,
      width: 36,
      length: 72,
      stopTimer: 0,
      sidewaysShift: null,
      drift: null,
      direction: 1,
      lastBusStopY: null,
      nearMissGiven: false,
      contactTimer: 0,
    };
    const near: TrafficVehicleState = { ...far, y: SPAWN.behindPlayerDespawnDistance - 1 };
    const traffic = [far, near];

    despawnBehindPlayer(traffic, 0);

    expect(far.active).toBe(false);
    expect(near.active).toBe(true);
  });
});

describe('fillInitialTraffic', () => {
  it('spawns up to the target active count, all within the player carriageway and non-overlapping', () => {
    const traffic = createTrafficPool();
    const rng = new Rng(1);
    fillInitialTraffic(traffic, rng, player, map);

    const active = traffic.filter((v) => v.active);
    expect(active.length).toBe(targetActiveCount);

    const edges = computeRoadEdges();
    for (const vehicle of active) {
      expect(vehicle.x - vehicle.width / 2).toBeGreaterThanOrEqual(edges.footpathPlayerRightX);
      expect(vehicle.x + vehicle.width / 2).toBeLessThanOrEqual(edges.dividerLeftX);
    }

    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        expect(rectsOverlap(active[i], active[j])).toBe(false);
      }
    }
  });

  it('is deterministic for a given seed', () => {
    const trafficA = createTrafficPool();
    const trafficB = createTrafficPool();
    fillInitialTraffic(trafficA, new Rng(7), player, map);
    fillInitialTraffic(trafficB, new Rng(7), player, map);
    expect(trafficA).toEqual(trafficB);
  });
});

describe('spawnTraffic', () => {
  it('tops up an under-populated pool without overlapping existing vehicles, skipping slots it cannot place', () => {
    const traffic = createTrafficPool();
    const rng = new Rng(3);

    // Pre-seed one active vehicle, including right where a naive spawn roll
    // would otherwise land, to exercise the overlap-retry path. Per §5.1
    // rule 4, a slot that can't find a clear spot within the attempt budget
    // is skipped for this call rather than retried indefinitely — so the
    // pool may land short of the target, but must never overlap.
    traffic[0].active = true;
    traffic[0].type = 'car';
    traffic[0].x = player.x;
    traffic[0].y = player.y - 1000;
    traffic[0].width = 36;
    traffic[0].length = 72;
    traffic[0].speed = 250;
    traffic[0].cruiseSpeed = 250;

    spawnTraffic(traffic, rng, player, map);

    const active = traffic.filter((v) => v.active);
    expect(active.length).toBeGreaterThan(1);
    expect(active.length).toBeLessThanOrEqual(targetActiveCount);

    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        expect(rectsOverlap(active[i], active[j])).toBe(false);
      }
    }
  });

  it('does nothing when the pool is already at the target active count', () => {
    const traffic = createTrafficPool();
    fillInitialTraffic(traffic, new Rng(5), player, map);
    const before = traffic.map((v) => ({ ...v }));

    spawnTraffic(traffic, new Rng(99), player, map);

    expect(traffic).toEqual(before);
  });

  it('spawns rickshaws in clusters sized within [minSize, maxSize], never overlapping', () => {
    const rickshawMap = new RouteMap([
      {
        id: 'rickshaw-test',
        length: 20000,
        lanes: 3,
        divider: true,
        density: 'high',
        spawn: { rickshaw: 20 },
        features: [],
      },
    ]);
    const traffic = createTrafficPool();
    fillInitialTraffic(traffic, new Rng(11), player, rickshawMap);

    const active = traffic.filter((v) => v.active);
    expect(active.length).toBeGreaterThan(0);
    for (const vehicle of active) {
      expect(vehicle.type).toBe('rickshaw');
    }

    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        expect(rectsOverlap(active[i], active[j])).toBe(false);
      }
    }
  });

  it('spawns a motorcycle wrong-way, heading toward the player, inside a mapped wrongWay zone', () => {
    const wrongWayMap = new RouteMap([
      {
        id: 'wrongway-test',
        length: 20000,
        lanes: 3,
        divider: true,
        density: 'low',
        spawn: { motorcycle: 10 },
        features: [{ type: 'wrongWay', from: 0, to: 20000 }],
      },
    ]);
    // Positioned well inside the segment (not at its y=0 edge) so the whole
    // spawn window ahead of the player falls inside the mapped wrongWay zone.
    const midSegmentPlayer = { ...player, y: 10000 };
    const traffic = createTrafficPool();
    fillInitialTraffic(traffic, new Rng(2), midSegmentPlayer, wrongWayMap);

    const active = traffic.filter((v) => v.active);
    expect(active.length).toBeGreaterThan(0);
    for (const vehicle of active) {
      expect(vehicle.type).toBe('motorcycle');
      expect(vehicle.direction).toBe(-1);
      expect(vehicle.speed).toBe(MOTORCYCLE_WRONG_WAY.speed);
      expect(vehicle.cruiseSpeed).toBe(MOTORCYCLE_WRONG_WAY.speed);
      expect(vehicle.drift).toBeNull();
    }
  });
});

describe('feedback fixes: fair, lane-aligned spawning', () => {
  const edges = computeRoadEdges();
  const leftX = edges.footpathPlayerRightX;
  const startPlayer = { x: 0, y: map.totalLength - 200, width: VEHICLES.car.width, length: VEHICLES.car.length };

  it('places every spawned vehicle at a lane centre, never on a lane line', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const traffic = createTrafficPool();
      fillInitialTraffic(traffic, new Rng(seed), startPlayer, map);
      for (const v of traffic.filter((t) => t.active)) {
        const offset = (v.x - leftX) % 90;
        expect(offset).toBeCloseTo(45, 5);
      }
    }
  });

  it('uses every lane, including the rightmost', () => {
    const seen = new Set<number>();
    for (let seed = 1; seed <= 30; seed++) {
      const traffic = createTrafficPool();
      fillInitialTraffic(traffic, new Rng(seed), startPlayer, map);
      for (const v of traffic.filter((t) => t.active)) seen.add(Math.floor((v.x - leftX) / 90));
    }
    expect([...seen].sort()).toEqual([0, 1, 2]);
  });

  it('keeps the start clear: nothing within SPAWN.startClearDistance ahead of the player', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const traffic = createTrafficPool();
      fillInitialTraffic(traffic, new Rng(seed), startPlayer, map);
      for (const v of traffic.filter((t) => t.active)) {
        expect(startPlayer.y - v.y).toBeGreaterThanOrEqual(SPAWN.startClearDistance);
      }
    }
  });

  it('never fills all lanes in one window, so a gap always exists', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const traffic = createTrafficPool();
      fillInitialTraffic(traffic, new Rng(seed), { ...startPlayer, y: map.totalLength - 10000 }, map);
      const active = traffic.filter((t) => t.active);
      for (const a of active) {
        const lanes = new Set(
          active.filter((b) => Math.abs(a.y - b.y) <= SPAWN.passableWindow / 2).map((b) => Math.floor((b.x - leftX) / 90)),
        );
        expect(lanes.size).toBeLessThan(3);
      }
    }
  });

  it('ramps density from the start fraction up to 100% over the ramp distance', () => {
    expect(densityRamp(0)).toBeCloseTo(SPAWN.rampStartFraction, 10);
    expect(densityRamp(SPAWN.rampDistance / 2)).toBeGreaterThan(SPAWN.rampStartFraction);
    expect(densityRamp(SPAWN.rampDistance)).toBe(1);
    expect(densityRamp(SPAWN.rampDistance * 5)).toBe(1);
  });

  it('spawns fewer vehicles at the start than later in the route', () => {
    const early = createTrafficPool();
    fillInitialTraffic(early, new Rng(7), startPlayer, map);
    const late = createTrafficPool();
    fillInitialTraffic(late, new Rng(7), { ...startPlayer, y: map.totalLength - 10000 }, map);
    expect(early.filter((t) => t.active).length).toBeLessThan(late.filter((t) => t.active).length);
  });
});

describe('collision tunnelling invariant', () => {
  it('the fastest possible closing speed moves less than the smallest vehicle dimension per step', () => {
    const fastestPlayer = Math.max(VEHICLES.car.maxSpeed, VEHICLES.motorcycle.maxSpeed);
    const fastestClosing = fastestPlayer + MOTORCYCLE_WRONG_WAY.speed; // head-on wrong-way motorcycle
    const smallestDimension = Math.min(VEHICLES.car.width, VEHICLES.motorcycle.width, 14);
    expect(fastestClosing / 60).toBeLessThan(smallestDimension);
  });
});

describe('traffic behind the player and recycling (feedback)', () => {
  const midPlayer = { x: 0, y: map.totalLength / 2, width: VEHICLES.car.width, length: VEHICLES.car.length };

  it('spawns traffic behind the player, off-screen, and never ahead of the route start', () => {
    const pool = createTrafficPool();
    spawnTrafficBehind(pool, new Rng(3), midPlayer, map);
    const behind = pool.filter((v) => v.active && v.y > midPlayer.y);
    expect(behind.length).toBeGreaterThan(0);
    for (const v of behind) {
      expect(v.y - midPlayer.y).toBeGreaterThanOrEqual(SPAWN.behindSpawnMinDistance);
      expect(v.y).toBeLessThanOrEqual(map.totalLength);
    }
  });

  it('does not spawn behind the player at the very start of the route', () => {
    const pool = createTrafficPool();
    spawnTrafficBehind(pool, new Rng(3), { ...midPlayer, y: map.totalLength - 100 }, map);
    expect(pool.some((v) => v.active)).toBe(false);
  });

  it('recycles vehicles that have driven far ahead, but not parked ones', () => {
    const pool = createTrafficPool();
    const ahead = pool[0];
    const parked = pool[1];
    Object.assign(ahead, { active: true, type: 'car', y: midPlayer.y - SPAWN.aheadDespawnDistance - 1 });
    Object.assign(parked, { active: true, type: 'parked', y: midPlayer.y - SPAWN.aheadDespawnDistance - 1 });
    despawnBehindPlayer(pool, midPlayer.y);
    expect(ahead.active).toBe(false);
    expect(parked.active).toBe(true);
  });
});
