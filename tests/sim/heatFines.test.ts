import { describe, expect, it } from 'vitest';
import { detectFine } from '../../src/sim/collision';
import { scoreForEvent } from '../../src/sim/scoring';
import { computeRoadEdges } from '../../src/sim/road';
import { RouteMap } from '../../src/sim/map';
import { SCORING, VEHICLES } from '../../src/sim/config';
import type { PlayerVehicleState, SimEvent } from '../../src/sim/types';

const car = VEHICLES.car;
const edges = computeRoadEdges();

function stateAt(x: number, overrides: Partial<PlayerVehicleState> = {}): PlayerVehicleState {
  return {
    x,
    y: 10000,
    heading: 0,
    speed: car.maxSpeed * 0.5,
    health: car.health,
    kerbCooldown: 0,
    reverseHold: 0,
    fineActive: false,
    ...overrides,
  };
}

const noZoneMap = new RouteMap([
  { id: 'no-zone', length: 20000, lanes: 3, divider: true, density: 'low', spawn: {}, features: [] },
]);
const policeMap = new RouteMap([
  {
    id: 'zone',
    length: 20000,
    lanes: 3,
    divider: true,
    density: 'low',
    spawn: {},
    features: [{ type: 'police', from: 5000, to: 15000 }],
  },
]);

describe('detectFine with heat (§3.6)', () => {
  const wrongSide = stateAt(edges.dividerLeftX + 20);

  it('is free outside a police zone at heat 0 and 1, but reports the violation for heat', () => {
    for (const level of [0, 1]) {
      const result = detectFine(wrongSide, car, noZoneMap, level);
      expect(result.events).toEqual([]);
      expect(result.fineActive).toBe(false);
      expect(result.outsideZoneViolation).toBe(true);
    }
  });

  it('fines outside a police zone from heat level 2', () => {
    const result = detectFine(wrongSide, car, noZoneMap, 2);
    expect(result.events).toContainEqual({ type: 'fine', healthLost: 0, fineReason: 'wrongSide', inPoliceZone: false });
    expect(result.fineActive).toBe(true);
  });

  it('fines once on entry, not every step, even outside a zone', () => {
    expect(detectFine({ ...wrongSide, fineActive: true }, car, noZoneMap, 3).events).toEqual([]);
  });

  it('holds a fine back during the rate limit and issues it once allowed', () => {
    const blocked = detectFine(wrongSide, car, policeMap, 0, false);
    expect(blocked.events).toEqual([]);
    expect(blocked.fineActive).toBe(false);

    const allowed = detectFine({ ...wrongSide, fineActive: blocked.fineActive }, car, policeMap, 0, true);
    expect(allowed.events).toHaveLength(1);
  });

  it('marks an in-zone fine as inPoliceZone and does not report it as an outside-zone violation', () => {
    const result = detectFine(wrongSide, car, policeMap);
    expect(result.events[0].inPoliceZone).toBe(true);
    expect(result.outsideZoneViolation).toBe(false);
  });
});

describe('scoreForEvent with heat (§3.6)', () => {
  const event = (partial: Partial<SimEvent> & Pick<SimEvent, 'type'>): SimEvent => ({ healthLost: 0, ...partial });

  it('scales fines by the heat level', () => {
    expect(scoreForEvent(event({ type: 'fine' }), 0)).toBe(-100);
    expect(scoreForEvent(event({ type: 'fine' }), 2)).toBe(-150);
    expect(scoreForEvent(event({ type: 'fine' }), 5)).toBe(-250);
  });

  it('does not scale other events', () => {
    expect(scoreForEvent(event({ type: 'nearMiss' }), 5)).toBe(SCORING.nearMissPoints);
    expect(scoreForEvent(event({ type: 'vehicleCollision', collisionClass: 'collision' }), 5)).toBe(
      SCORING.collisionPoints,
    );
  });
});
