import { describe, expect, it } from 'vitest';
import {
  createHeatState,
  fineAmount,
  fineMultiplier,
  heatForEvent,
  heatPenaltyForPeak,
  levelForValue,
  stepHeat,
  type HeatStepInput,
} from '../../src/sim/heat';
import { HEAT, SCORING, SIM } from '../../src/sim/config';
import type { HeatState, SimEvent } from '../../src/sim/types';

const dt = SIM.stepSeconds;

function input(overrides: Partial<HeatStepInput> = {}): HeatStepInput {
  return {
    dt,
    events: [],
    outsideZoneViolation: false,
    hornPressedDuringCooldown: false,
    fineIssued: false,
    horn: false,
    ...overrides,
  };
}

function withValue(value: number, overrides: Partial<HeatState> = {}): HeatState {
  return { ...createHeatState(), value, level: levelForValue(value), peakLevel: levelForValue(value), ...overrides };
}

const collision = (collisionClass: 'scrape' | 'collision' | 'highSpeed'): SimEvent => ({
  type: 'vehicleCollision',
  healthLost: 0,
  collisionClass,
});

describe('levelForValue', () => {
  it('uses the thresholds exactly at their boundaries', () => {
    expect(levelForValue(0)).toBe(0);
    expect(levelForValue(14.9)).toBe(0);
    expect(levelForValue(15)).toBe(1);
    expect(levelForValue(34.9)).toBe(1);
    expect(levelForValue(35)).toBe(2);
    expect(levelForValue(55)).toBe(3);
    expect(levelForValue(74.9)).toBe(3);
    expect(levelForValue(75)).toBe(4);
    expect(levelForValue(90)).toBe(5);
    expect(levelForValue(100)).toBe(5);
  });
});

describe('heatForEvent', () => {
  it('adds the amount for each source', () => {
    expect(heatForEvent({ type: 'fine', healthLost: 0, inPoliceZone: true })).toBe(HEAT.sources.fineInPoliceZone);
    expect(heatForEvent(collision('scrape'))).toBe(HEAT.sources.scrape);
    expect(heatForEvent(collision('collision'))).toBe(HEAT.sources.collision);
    expect(heatForEvent(collision('highSpeed'))).toBe(HEAT.sources.highSpeedCollision);
  });

  it('adds nothing for fines outside zones, kerb/divider contact, near misses or invulnerable contact', () => {
    expect(heatForEvent({ type: 'fine', healthLost: 0, inPoliceZone: false })).toBe(0);
    expect(heatForEvent({ type: 'kerbContact', healthLost: 5 })).toBe(0);
    expect(heatForEvent({ type: 'dividerContact', healthLost: 5 })).toBe(0);
    expect(heatForEvent({ type: 'nearMiss', healthLost: 0 })).toBe(0);
    // §8.1 rule 4: a repeated-contact event during invulnerability has no class.
    expect(heatForEvent({ type: 'vehicleCollision', healthLost: 0 })).toBe(0);
  });
});

describe('stepHeat', () => {
  it('adds heat from events and raises the level with a heatChanged event', () => {
    const result = stepHeat(createHeatState(), input({ events: [collision('collision')] }));
    expect(result.heat.value).toBe(HEAT.sources.collision);
    expect(result.heat.level).toBe(1);
    expect(result.events).toContainEqual({ type: 'heatChanged', healthLost: 0, heatLevel: 1, previousHeatLevel: 0 });
  });

  it('adds 6 per second while driving off-road outside a police zone', () => {
    let heat = createHeatState();
    for (let i = 0; i < 60; i++) heat = stepHeat(heat, input({ outsideZoneViolation: true })).heat;
    expect(heat.value).toBeCloseTo(HEAT.sources.outsideZonePerSecond, 5);
  });

  it('adds heat for a horn press during cooldown', () => {
    const result = stepHeat(createHeatState(), input({ hornPressedDuringCooldown: true, horn: true }));
    expect(result.heat.value).toBe(HEAT.sources.hornDuringCooldown);
    expect(result.heat.hornHeld).toBe(true);
  });

  it('does not decay for 3 s after heat is added, then decays 4 per second', () => {
    let heat = stepHeat(createHeatState(), input({ events: [collision('highSpeed')] })).heat;
    const start = heat.value;

    for (let i = 0; i < 60 * 2.9; i++) heat = stepHeat(heat, input()).heat;
    expect(heat.value).toBe(start);

    // Cross the grace period, then measure exactly one second of decay.
    for (let i = 0; i < 60 * 0.2; i++) heat = stepHeat(heat, input()).heat;
    const before = heat.value;
    for (let i = 0; i < 60; i++) heat = stepHeat(heat, input()).heat;
    expect(before - heat.value).toBeCloseTo(HEAT.decayPerSecond, 5);
  });

  it('clamps at 0 and at the maximum', () => {
    expect(stepHeat(withValue(99), input({ events: [collision('highSpeed')] })).heat.value).toBe(HEAT.maxValue);

    let heat = withValue(1, { secondsSinceHeat: 10 });
    for (let i = 0; i < 60; i++) heat = stepHeat(heat, input()).heat;
    expect(heat.value).toBe(0);
  });

  it('tracks the peak level, which does not fall when heat decays', () => {
    let heat = stepHeat(withValue(30), input({ events: [collision('highSpeed')] })).heat;
    expect(heat.peakLevel).toBe(3);
    heat = { ...heat, secondsSinceHeat: 10 };
    for (let i = 0; i < 60 * 10; i++) heat = stepHeat(heat, input()).heat;
    expect(heat.level).toBeLessThan(3);
    expect(heat.peakLevel).toBe(3);
  });

  it('applies the time penalty on a rise into level 3, but not into level 2', () => {
    const toTwo = stepHeat(withValue(30), input({ events: [collision('collision')] }));
    expect(toTwo.heat.level).toBe(2);
    expect(toTwo.timePenalty).toBe(0);

    const toThree = stepHeat(withValue(50), input({ events: [collision('collision')] }));
    expect(toThree.heat.level).toBe(3);
    expect(toThree.timePenalty).toBe(HEAT.timePenaltySeconds);
    expect(toThree.events).toContainEqual({ type: 'timePenalty', healthLost: 0, penaltySeconds: HEAT.timePenaltySeconds });
  });

  it('charges one time penalty for a jump over several levels', () => {
    const result = stepHeat(withValue(45), input({ events: [collision('highSpeed')] }));
    expect(result.heat.level).toBe(4);
    expect(result.timePenalty).toBe(HEAT.timePenaltySeconds);
  });

  it('limits time penalties to one per 10 s, and allows another afterwards', () => {
    const first = stepHeat(withValue(50), input({ events: [collision('collision')] }));
    expect(first.timePenalty).toBe(3);

    // Level 3 -> 4 straight away: still on cooldown.
    const second = stepHeat({ ...first.heat, value: 70, level: 3 }, input({ events: [collision('collision')] }));
    expect(second.heat.level).toBe(4);
    expect(second.timePenalty).toBe(0);

    // After the cooldown a new rise is penalised again.
    let heat: HeatState = { ...second.heat, value: 70, level: 3 };
    for (let i = 0; i < 60 * 10; i++) heat = { ...stepHeat(heat, input()).heat, value: 70, level: 3 };
    const third = stepHeat(heat, input({ events: [collision('collision')] }));
    expect(third.timePenalty).toBe(3);
  });

  it('records fines for the rate limit', () => {
    const fined = stepHeat(createHeatState(), input({ fineIssued: true }));
    expect(fined.heat.secondsSinceFine).toBe(0);
    expect(stepHeat(fined.heat, input()).heat.secondsSinceFine).toBeCloseTo(dt, 10);
  });
});

describe('fines and penalties', () => {
  it('scales the fine by level and rounds to the nearest 5', () => {
    const base = SCORING.finePoints;
    expect(fineAmount(0, base)).toBe(-100);
    expect(fineAmount(1, base)).toBe(-125);
    expect(fineAmount(2, base)).toBe(-150);
    expect(fineAmount(3, base)).toBe(-175);
    expect(fineAmount(4, base)).toBe(-200);
    expect(fineAmount(5, base)).toBe(-250);
    expect(fineAmount(0, -103)).toBe(-105);
    expect(fineMultiplier(99)).toBe(2.5);
  });

  it('takes 50 points per peak level, and nothing for a clean run', () => {
    expect(heatPenaltyForPeak(0)).toBe(0);
    expect(heatPenaltyForPeak(3)).toBe(150);
    expect(heatPenaltyForPeak(5)).toBe(250);
  });
});
