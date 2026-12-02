import { describe, expect, it } from 'vitest';
import { createTrafficPool, stepTraffic } from '../../src/sim/traffic';
import { spawnPolice } from '../../src/sim/spawner';
import { trySpawnRoadblock } from '../../src/sim/roadblock';
import { Rng } from '../../src/sim/rng';
import { Sim } from '../../src/sim/sim';
import { RouteMap } from '../../src/sim/map';
import { computeRoadEdges } from '../../src/sim/road';
import { HEAT, RUN, SIM, TRAFFIC, VEHICLES } from '../../src/sim/config';
import type { Input, TrafficVehicleState } from '../../src/sim/types';

const longRoad = new RouteMap([
  { id: 'long', length: 20000, lanes: 3, divider: true, density: 'low', spawn: {}, features: [] },
]);
const car = VEHICLES.car;
const edges = computeRoadEdges(3);
const playerAt = (y: number) => ({
  x: (edges.footpathPlayerRightX + edges.dividerLeftX) / 2,
  y,
  width: car.width,
  length: car.length,
});
const idle: Input = { throttle: 0, brake: 0, steer: 0, horn: false };

const activePolice = (pool: TrafficVehicleState[]) => pool.filter((v) => v.active && v.type === 'police');
const activeBarriers = (pool: TrafficVehicleState[]) => pool.filter((v) => v.active && v.type === 'barrier');

describe('police cars (§5.5)', () => {
  it.each([0, 1, 2, 3, 4, 5])('spawns the right number at heat level %i', (level) => {
    const pool = createTrafficPool();
    const rng = new Rng(11);
    spawnPolice(pool, rng, playerAt(15000), longRoad, level);
    expect(activePolice(pool)).toHaveLength(HEAT.policeCount[level]);
  });

  it('draws no random numbers at heat 0, so existing seeds are unchanged', () => {
    const rng = new Rng(5);
    const reference = new Rng(5);
    spawnPolice(createTrafficPool(), rng, playerAt(15000), longRoad, 0);
    expect(rng.next()).toBe(reference.next());
  });

  it('spawns ahead of the player at 200-250 px/s and car size, without overlapping others', () => {
    const pool = createTrafficPool();
    spawnPolice(pool, new Rng(2), playerAt(15000), longRoad, 5);
    for (const cop of activePolice(pool)) {
      expect(cop.y).toBeLessThan(15000);
      expect(cop.speed).toBeGreaterThanOrEqual(TRAFFIC.police.speedMin);
      expect(cop.speed).toBeLessThanOrEqual(TRAFFIC.police.speedMax);
      expect([cop.width, cop.length]).toEqual([TRAFFIC.police.width, TRAFFIC.police.length]);
    }
  });

  it('does not top up beyond the level count, and does not replace cars when heat drops', () => {
    const pool = createTrafficPool();
    const rng = new Rng(3);
    spawnPolice(pool, rng, playerAt(15000), longRoad, 4);
    spawnPolice(pool, rng, playerAt(15000), longRoad, 4);
    expect(activePolice(pool)).toHaveLength(HEAT.policeCount[4]);

    spawnPolice(pool, rng, playerAt(15000), longRoad, 1);
    expect(activePolice(pool)).toHaveLength(HEAT.policeCount[4]);
  });

  it('never pursues: keeps its lane and its own speed whatever the player does', () => {
    const pool = createTrafficPool();
    spawnPolice(pool, new Rng(9), playerAt(15000), longRoad, 1);
    const cop = activePolice(pool)[0];
    const startX = cop.x;
    const cruise = cop.cruiseSpeed;
    const player = { ...playerAt(cop.y + 400), speed: 420 }; // player close behind, fast

    for (let i = 0; i < 300; i++) {
      stepTraffic(pool, [pool.indexOf(cop)], player, [], SIM.stepSeconds, longRoad, new Rng(1));
    }
    expect(cop.x).toBe(startX);
    expect(cop.speed).toBe(cruise);
    expect(cop.sidewaysShift).toBeNull();
    expect(cop.drift).toBeNull();
  });
});

describe('roadblocks (§5.5)', () => {
  const rb = (pool: TrafficVehicleState[], rng: Rng, playerY: number, level: number, since = 100) =>
    trySpawnRoadblock(pool, rng, longRoad, playerY, level, since);

  it('does not appear below heat level 4', () => {
    for (const level of [0, 1, 2, 3]) {
      const pool = createTrafficPool();
      expect(rb(pool, new Rng(1), 15000, level)).toBe(false);
      expect(activeBarriers(pool)).toHaveLength(0);
    }
  });

  it('appears from level 4, 900 px ahead, as two static pieces with an 80 px gap that every vehicle fits through', () => {
    for (const level of [4, 5]) {
      const pool = createTrafficPool();
      expect(rb(pool, new Rng(1), 15000, level)).toBe(true);
      const pieces = activeBarriers(pool).sort((a, b) => a.x - b.x);
      expect(pieces).toHaveLength(2);
      for (const piece of pieces) {
        expect(piece.y).toBe(15000 - HEAT.roadblock.leadDistance);
        expect(piece.speed).toBe(0);
        expect(piece.nearMissGiven).toBe(true);
      }
      const [left, right] = pieces;
      const gapStart = left.x + left.width / 2;
      const gapEnd = right.x - right.width / 2;
      expect(gapEnd - gapStart).toBeCloseTo(HEAT.roadblock.gapWidth, 6);
      expect(left.x - left.width / 2).toBeCloseTo(edges.footpathPlayerRightX, 6);
      expect(right.x + right.width / 2).toBeCloseTo(edges.dividerLeftX, 6);
      // §5.5: passable by every playable vehicle, bus included.
      for (const vehicle of Object.values(VEHICLES)) expect(gapEnd - gapStart).toBeGreaterThan(vehicle.width);
    }
  });

  it('allows only one at a time, and spaces new ones 25 s apart', () => {
    const pool = createTrafficPool();
    const rng = new Rng(4);
    expect(rb(pool, rng, 15000, 4)).toBe(true);
    expect(rb(pool, rng, 15000, 4)).toBe(false); // one exists

    for (const piece of activeBarriers(pool)) piece.active = false; // it despawned behind the player
    expect(rb(pool, rng, 14000, 4, HEAT.roadblock.spacingSeconds - 0.1)).toBe(false);
    expect(rb(pool, rng, 14000, 4, HEAT.roadblock.spacingSeconds)).toBe(true);
  });

  it('never appears within 1,500 px of the finish zone', () => {
    const limit = RUN.finish.length + HEAT.roadblock.finishExclusion;
    const tooClose = limit + HEAT.roadblock.leadDistance - 1; // barrier would land just inside the limit
    const fine = limit + HEAT.roadblock.leadDistance;
    expect(rb(createTrafficPool(), new Rng(1), tooClose, 5)).toBe(false);
    expect(rb(createTrafficPool(), new Rng(1), fine, 5)).toBe(true);
  });

  it('waits for a clear stretch instead of overlapping traffic', () => {
    const pool = createTrafficPool();
    const blocker = pool[0];
    Object.assign(blocker, { active: true, type: 'car', x: 250, y: 15000 - HEAT.roadblock.leadDistance, width: 36, length: 72 });
    const rng = new Rng(1);
    const reference = new Rng(1);
    expect(rb(pool, rng, 15000, 4)).toBe(false);
    expect(rng.next()).toBe(reference.next()); // no random number spent while waiting
  });

  it('stays put even when a faster vehicle is ahead of it', () => {
    const pool = createTrafficPool();
    rb(pool, new Rng(1), 15000, 4);
    const [piece] = activeBarriers(pool);
    const startY = piece.y;
    const runner = pool.find((v) => !v.active)!;
    Object.assign(runner, { active: true, type: 'car', x: piece.x, y: startY - 200, speed: 250, cruiseSpeed: 250, width: 36, length: 72, direction: 1 });

    const order = pool.map((_, i) => i).filter((i) => pool[i].active).sort((a, b) => pool[a].y - pool[b].y);
    for (let i = 0; i < 120; i++) {
      stepTraffic(pool, order, { ...playerAt(startY + 2000), speed: 0 }, [], SIM.stepSeconds, longRoad, new Rng(1));
    }
    expect(piece.y).toBe(startY);
    expect(piece.speed).toBe(0);
  });
});

describe('heat in the full sim', () => {
  it('stays at 0 with no rule-breaking or crashes, with no police or roadblocks', () => {
    const sim = new Sim(1, longRoad, 15000);
    for (let i = 0; i < 600; i++) sim.step(SIM.stepSeconds, idle);
    expect(sim.state.heat.value).toBe(0);
    expect(sim.state.traffic.some((v) => v.active && (v.type === 'police' || v.type === 'barrier'))).toBe(false);
    expect(sim.state.heatPenalty).toBe(0);
  });

  it('adds heat once per horn press during the cooldown, not for the press that sounds the horn', () => {
    const sim = new Sim(1, longRoad, 15000);
    const horn: Input = { ...idle, horn: true };

    sim.step(SIM.stepSeconds, horn); // sounds the horn
    expect(sim.state.heat.value).toBe(0);
    sim.step(SIM.stepSeconds, horn); // held: not a new press
    expect(sim.state.heat.value).toBe(0);

    sim.step(SIM.stepSeconds, idle); // release
    sim.step(SIM.stepSeconds, horn); // new press during the 2 s cooldown
    expect(sim.state.heat.value).toBe(HEAT.sources.hornDuringCooldown);
    sim.step(SIM.stepSeconds, horn);
    expect(sim.state.heat.value).toBeLessThanOrEqual(HEAT.sources.hornDuringCooldown);
  });

  it('is deterministic with heat in play: the same seed and inputs give the same run', () => {
    const horn = (i: number): Input => ({ throttle: 1, brake: 0, steer: i % 90 < 30 ? 1 : 0, horn: i % 7 === 0 });
    const run = () => {
      const sim = new Sim(21, longRoad, 15000);
      for (let i = 0; i < 1200; i++) sim.step(SIM.stepSeconds, horn(i));
      return JSON.stringify(sim.state);
    };
    expect(run()).toBe(run());
  });

  it('finishes a clean run with no heat penalty', () => {
    const sim = new Sim(1, longRoad, 100);
    const events = sim.step(SIM.stepSeconds, idle);
    expect(events.some((e) => e.type === 'finish')).toBe(true);
    expect(sim.state.heat.peakLevel).toBe(0);
    expect(sim.state.heatPenalty).toBe(0);
  });
});
