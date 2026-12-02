import { describe, expect, it } from 'vitest';
import { Sim } from '../../src/sim/sim';
import { RUN, SIM, VEHICLES } from '../../src/sim/config';
import { createDefaultTestMap, RouteMap } from '../../src/sim/map';
import { densityRamp } from '../../src/sim/spawner';
import type { Input } from '../../src/sim/types';

const map = createDefaultTestMap();

function rectsOverlap(
  a: { x: number; y: number; width: number; length: number },
  b: { x: number; y: number; width: number; length: number },
): boolean {
  return Math.abs(a.x - b.x) < a.width / 2 + b.width / 2 && Math.abs(a.y - b.y) < a.length / 2 + b.length / 2;
}

// A fixed, varied input sequence (not randomness — determinism must hold
// given any identical sequence of inputs, seeded or not).
function inputAt(step: number): Input {
  const phase = step % 120;
  return {
    throttle: phase < 80 ? 1 : 0,
    brake: phase >= 80 && phase < 100 ? 1 : 0,
    steer: phase < 40 ? 1 : phase < 60 ? -1 : 0,
    horn: phase === 0,
  };
}

describe('Sim', () => {
  it('produces an identical final state for the same seed and input sequence', () => {
    const a = new Sim(42, map, 10000);
    const b = new Sim(42, map, 10000);

    for (let i = 0; i < 500; i++) {
      a.step(SIM.stepSeconds, inputAt(i));
      b.step(SIM.stepSeconds, inputAt(i));
    }

    expect(a.state).toEqual(b.state);
  });

  it('starts the player centered in the player carriageway, at the given startY', () => {
    const sim = new Sim(1, map, 5000);
    expect(sim.state.player.y).toBe(5000);
    expect(sim.state.stepCount).toBe(0);
  });

  it('advances stepCount and elapsedSeconds on each step', () => {
    const sim = new Sim(1, map, 0);
    sim.step(SIM.stepSeconds, { throttle: 0, brake: 0, steer: 0, horn: false });
    expect(sim.state.stepCount).toBe(1);
    expect(sim.state.elapsedSeconds).toBeCloseTo(SIM.stepSeconds, 10);
  });

  it('uses the motorcycle config when constructed with vehicleId "motorcycle"', () => {
    const sim = new Sim(1, map, 5000, 'motorcycle');
    expect(sim.state.player.health).toBe(VEHICLES.motorcycle.health);
    expect(sim.state.player.health).not.toBe(VEHICLES.car.health);
  });

  it('fills the traffic pool to the target density on construction', () => {
    const sim = new Sim(1, map, 10000);
    // Counts the vehicles ahead of the player; the ones behind have their own, separate target.
    const active = sim.state.traffic.filter((v) => v.active && v.y <= sim.state.player.y && v.type !== 'police' && v.type !== 'barrier' && v.type !== 'parked');
    expect(active.length).toBe(map.targetActiveCountAt(10000));
  });

  it('never lets two active traffic vehicles overlap, across many steps and spawns', () => {
    const sim = new Sim(123, map, 50000);
    const input: Input = { throttle: 1, brake: 0, steer: 0, horn: false };

    for (let i = 0; i < 2000; i++) {
      sim.step(SIM.stepSeconds, input);
      const active = sim.state.traffic.filter((v) => v.active && v.type !== 'police' && v.type !== 'barrier'); // §5.5: heat adds these on top of the density target
      for (let a = 0; a < active.length; a++) {
        for (let b = a + 1; b < active.length; b++) {
          expect(rectsOverlap(active[a], active[b])).toBe(false);
        }
      }
    }
  });

  it('keeps the traffic pool topped up as vehicles despawn behind the player', () => {
    const sim = new Sim(55, map, 50000);
    const input: Input = { throttle: 1, brake: 0, steer: 0, horn: false };

    for (let i = 0; i < 3000; i++) {
      sim.step(SIM.stepSeconds, input);
    }

    const active = sim.state.traffic.filter((v) => v.active && v.y <= sim.state.player.y && v.type !== 'police' && v.type !== 'barrier' && v.type !== 'parked');
    const progress = map.totalLength - sim.state.player.y;
    // Topped up to at least the target; vehicles that overtook the player from behind can push it above.
    expect(active.length).toBeGreaterThanOrEqual(Math.round(map.targetActiveCountAt(sim.state.player.y) * densityRamp(progress)));
  });

  it('fails on time, freezes state and stops emitting events once failed', () => {
    // Stays well outside the finish zone (never moves, with zero throttle) so
    // the timer runs out before checkFinish could ever fire instead.
    const sim = new Sim(1, map, map.totalLength);
    const input: Input = { throttle: 0, brake: 0, steer: 0, horn: false };
    const totalSteps = Math.ceil(RUN.timeLimitSeconds / SIM.stepSeconds);

    let sawFail = false;
    for (let i = 0; i < totalSteps; i++) {
      const events = sim.step(SIM.stepSeconds, input);
      if (events.some((e) => e.type === 'fail')) sawFail = true;
    }

    expect(sawFail).toBe(true);
    expect(sim.state.runStatus).toBe('failed');
    expect(sim.state.failReason).toBe('time');

    const frozen = sim.state;
    const events = sim.step(SIM.stepSeconds, input);
    expect(events).toEqual([]);
    expect(sim.state).toBe(frozen);
  });

  it('gives the same score for the same seed and input sequence', () => {
    const a = new Sim(7, map, 10000);
    const b = new Sim(7, map, 10000);
    const input: Input = { throttle: 1, brake: 0, steer: 0, horn: false };

    for (let i = 0; i < 500; i++) {
      a.step(SIM.stepSeconds, input);
      b.step(SIM.stepSeconds, input);
    }

    expect(a.state.score).toBe(b.state.score);
  });

  it('starts the player inside the road, not on its edge', () => {
    const sim = new Sim(3, map);
    expect(sim.state.player.y).toBeLessThan(map.totalLength - VEHICLES.car.length / 2);
  });

  it('braking from a standstill never rolls the car backwards past the start wall', () => {
    const sim = new Sim(3, map);
    const startY = sim.state.player.y;
    const brake: Input = { throttle: 0, brake: 1, steer: 0, horn: false };

    for (let i = 0; i < 600; i++) sim.step(SIM.stepSeconds, brake);

    expect(sim.state.player.y).toBeLessThanOrEqual(map.totalLength - VEHICLES.car.length / 2 + 1e-6);
    expect(sim.state.player.y).toBeGreaterThanOrEqual(startY);
  });

  it('keeps the car at exactly zero speed when no pedals are pressed at rest', () => {
    const sim = new Sim(3, map);
    const none: Input = { throttle: 0, brake: 0, steer: 0, horn: false };
    for (let i = 0; i < 120; i++) sim.step(SIM.stepSeconds, none);
    expect(sim.state.player.speed).toBe(0);
  });

  it('freezes the timer while stopped right behind a vehicle in a jam zone', () => {
    const jamMap = new RouteMap([
      {
        id: 'jam',
        length: 20000,
        lanes: 3,
        divider: true,
        density: 'low',
        spawn: {},
        features: [{ type: 'jam', from: 0, to: 20000 }],
      },
    ]);
    const sim = new Sim(1, jamMap);
    const player = sim.state.player;
    const blocker = sim.state.traffic[0] as { active: boolean; x: number; y: number; width: number; length: number; speed: number; cruiseSpeed: number; type: string };
    blocker.active = true;
    blocker.type = 'parked';
    blocker.x = player.x;
    blocker.y = player.y - VEHICLES.car.length / 2 - 36 / 2 - 40;
    blocker.width = 36;
    blocker.length = 72;
    blocker.speed = 0;
    blocker.cruiseSpeed = 0;

    const none: Input = { throttle: 0, brake: 0, steer: 0, horn: false };
    for (let i = 0; i < 60; i++) sim.step(SIM.stepSeconds, none);

    expect(sim.state.timerFrozen).toBe(true);
    expect(sim.state.elapsedSeconds).toBe(0);
  });
});

describe('every playable vehicle', () => {
  const ids = Object.keys(VEHICLES) as (keyof typeof VEHICLES)[];

  it.each(ids)('%s fits inside a lane and has sane stats', (id) => {
    const v = VEHICLES[id];
    expect(v.width).toBeLessThan(90); // ROAD.laneWidth
    expect(v.maxSpeed).toBeGreaterThan(0);
    expect(v.reverseMax).toBeLessThan(v.maxSpeed);
    expect(v.health).toBeGreaterThan(0);
  });

  it.each(ids)('%s can drive a few seconds without crashing the sim', (id) => {
    const sim = new Sim(11, map, undefined, id);
    const gas: Input = { throttle: 1, brake: 0, steer: 0, horn: false };
    for (let i = 0; i < 300; i++) sim.step(SIM.stepSeconds, gas);
    expect(sim.state.player.y).toBeLessThan(map.totalLength - 200);
  });

  it('repairs a damaged car after a long crash-free stretch', () => {
    const emptyMap = new RouteMap([
      { id: 'open', length: 20000, lanes: 3, divider: true, density: 'low', spawn: {}, features: [] },
    ]);
    const sim = new Sim(5, emptyMap, undefined, 'car');
    // Damage the car by driving into the kerb once, then drive straight and clear.
    const damaged = { ...sim.state.player, health: 50 };
    (sim as unknown as { _state: { player: typeof damaged } })._state.player = damaged;

    const gas: Input = { throttle: 1, brake: 0, steer: 0, horn: false };
    for (let i = 0; i < 60 * 25; i++) sim.step(SIM.stepSeconds, gas);

    expect(sim.state.player.health).toBeGreaterThan(50);
  });
});

describe('end of the road', () => {
  const emptyMap = new RouteMap([
    { id: 'open', length: 20000, lanes: 3, divider: true, density: 'low', spawn: {}, features: [] },
  ]);

  it('stops the car at the finish line and finishes the run, with a crash penalty when arriving fast', () => {
    const sim = new Sim(1, emptyMap, 600);
    const gas: Input = { throttle: 1, brake: 0, steer: 0, horn: false };
    const events = [];
    for (let i = 0; i < 60 * 10 && sim.state.runStatus === 'playing'; i++) events.push(...sim.step(SIM.stepSeconds, gas));

    expect(sim.state.runStatus).toBe('finished');
    expect(sim.state.player.y).toBeCloseTo(VEHICLES.car.length / 2, 5);
    expect(sim.state.player.health).toBe(VEHICLES.car.health - RUN.endWallHealthLoss);
    expect(events.some((e) => e.type === 'kerbContact' && e.healthLost === RUN.endWallHealthLoss)).toBe(true);
  });

  it('never lets the car go past the end of the road', () => {
    const sim = new Sim(1, emptyMap, 600);
    const gas: Input = { throttle: 1, brake: 0, steer: 0, horn: false };
    let minY = Infinity;
    for (let i = 0; i < 60 * 10; i++) {
      sim.step(SIM.stepSeconds, gas);
      minY = Math.min(minY, sim.state.player.y);
    }
    expect(minY).toBeGreaterThanOrEqual(VEHICLES.car.length / 2 - 1e-6);
  });
});

describe('a stopped player still sees traffic (feedback)', () => {
  it('keeps traffic flowing past the player while they sit still', async () => {
    const { readFileSync } = await import('node:fs');
    const { RouteMap, validateSegments } = await import('../../src/sim/map');
    const v = validateSegments(JSON.parse(readFileSync('public/assets/maps/mohakhali-banani.json', 'utf8')));
    if (!v.valid) throw new Error(v.errors.join('; '));
    const routeMap = new RouteMap(v.segments);
    // Start well into the route so there is road behind the player.
    const sim = new Sim(5, routeMap, routeMap.totalLength / 2);
    const idle = { throttle: 0, brake: 0, steer: 0, horn: false } as const;
    let nearbySamples = 0;
    for (let step = 0; step < 60 * 30; step++) {
      sim.step(1 / 60, idle);
      if (step % 60 !== 0 || step < 60 * 10) continue;
      const { player, traffic } = sim.state;
      // "Visible" ~ within a screen of the player (behind: ~380px, ahead: ~900px).
      if (traffic.some((t) => t.active && t.type !== 'parked' && t.y > player.y - 900 && t.y < player.y + 380)) nearbySamples++;
    }
    expect(nearbySamples).toBeGreaterThan(15); // of 20 samples
  }, 60000);
});
