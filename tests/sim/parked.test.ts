import { describe, expect, it } from 'vitest';
import { createTrafficPool, stepTraffic } from '../../src/sim/traffic';
import { Rng } from '../../src/sim/rng';
import { RouteMap } from '../../src/sim/map';
import { SIM } from '../../src/sim/config';

const road = new RouteMap([
  { id: 'long', length: 20000, lanes: 3, divider: true, density: 'low', spawn: {}, features: [] },
]);

describe('parked vehicles (§5.2)', () => {
  it('never move, even with a faster vehicle ahead of them', () => {
    const pool = createTrafficPool();
    Object.assign(pool[0], { active: true, type: 'parked', x: 250, y: 10000, speed: 0, cruiseSpeed: 0, width: 36, length: 72, direction: 1 });
    Object.assign(pool[1], { active: true, type: 'car', x: 250, y: 9870, speed: 250, cruiseSpeed: 250, width: 36, length: 72, direction: 1 });

    for (let i = 0; i < 120; i++) {
      stepTraffic(pool, [1, 0], { x: 400, y: 12000, width: 36, length: 72, speed: 0 }, [], SIM.stepSeconds, road, new Rng(1));
    }
    expect(pool[0].y).toBe(10000);
    expect(pool[0].speed).toBe(0);
  });
});
