import { describe, expect, it } from 'vitest';
import { comboMultiplier, createComboState, stepCombo } from '../../src/sim/combo';
import { COMBO, NEAR_MISS, SCORING } from '../../src/sim/config';
import type { ComboState, SimEvent } from '../../src/sim/types';

const nearMiss: SimEvent = { type: 'nearMiss', healthLost: 0 };
const scrape: SimEvent = { type: 'vehicleCollision', healthLost: 0, collisionClass: 'scrape' };
const collision: SimEvent = { type: 'vehicleCollision', healthLost: 15, collisionClass: 'collision' };
const repeatContact: SimEvent = { type: 'vehicleCollision', healthLost: 0 };
const fine: SimEvent = { type: 'fine', healthLost: 0 };
const DT = 1 / 60;

function run(start: ComboState, events: SimEvent[], dt = DT) {
  return stepCombo(start, events, dt);
}

describe('comboMultiplier', () => {
  it('is 1 for the first near miss and rises by the step', () => {
    expect(comboMultiplier(1)).toBe(1);
    expect(comboMultiplier(2)).toBeCloseTo(1 + COMBO.multiplierStep);
    expect(comboMultiplier(3)).toBeCloseTo(1 + 2 * COMBO.multiplierStep);
  });

  it('never exceeds the cap', () => {
    expect(comboMultiplier(1000)).toBe(COMBO.maxMultiplier);
  });
});

describe('stepCombo', () => {
  it('starts a streak on the first near miss with no bonus', () => {
    const step = run(createComboState(), [nearMiss]);
    expect(step.combo.count).toBe(1);
    expect(step.combo.peak).toBe(1);
    expect(step.bonusPoints).toBe(0);
    expect(step.events).toEqual([{ type: 'comboChanged', healthLost: 0, comboCount: 1, comboMultiplier: 1 }]);
  });

  it('adds bonus points as the streak grows', () => {
    let combo = createComboState();
    let total = 0;
    for (let i = 0; i < 3; i++) {
      const step = run(combo, [nearMiss]);
      combo = step.combo;
      total += step.bonusPoints;
    }
    const expected =
      Math.round(SCORING.nearMissPoints * comboMultiplier(2)) -
      SCORING.nearMissPoints +
      (Math.round(SCORING.nearMissPoints * comboMultiplier(3)) - SCORING.nearMissPoints);
    expect(total).toBe(expected);
    expect(combo.count).toBe(3);
  });

  it('handles two near misses in the same step', () => {
    const step = run(createComboState(), [nearMiss, nearMiss]);
    expect(step.combo.count).toBe(2);
    expect(step.events.filter((e) => e.type === 'comboChanged')).toHaveLength(2);
  });

  it('keeps the streak while near misses arrive inside the window', () => {
    let combo = run(createComboState(), [nearMiss]).combo;
    combo = run(combo, [], COMBO.windowSeconds - 0.1).combo;
    expect(combo.count).toBe(1);
    combo = run(combo, [nearMiss], 0.05).combo;
    expect(combo.count).toBe(2);
  });

  it('breaks the streak when the window runs out', () => {
    const start = run(createComboState(), [nearMiss, nearMiss]).combo;
    const step = run(start, [], COMBO.windowSeconds + 0.1);
    expect(step.combo.count).toBe(0);
    expect(step.combo.peak).toBe(2);
    expect(step.events).toEqual([{ type: 'comboBroken', healthLost: 0, comboCount: 2 }]);
  });

  it('a near miss after expiry starts a fresh streak at multiplier 1', () => {
    const start = run(createComboState(), [nearMiss, nearMiss]).combo;
    const step = run(start, [nearMiss], COMBO.windowSeconds + 0.1);
    expect(step.combo.count).toBe(1);
    expect(step.bonusPoints).toBe(0);
    expect(step.combo.peak).toBe(2);
  });

  it.each([
    ['scrape', scrape],
    ['collision', collision],
    ['fine', fine],
  ])('a %s breaks the streak', (_name, event) => {
    const start = run(createComboState(), [nearMiss, nearMiss]).combo;
    const step = run(start, [event]);
    expect(step.combo.count).toBe(0);
    expect(step.events).toEqual([{ type: 'comboBroken', healthLost: 0, comboCount: 2 }]);
  });

  it('a zero-damage repeat contact does not break the streak', () => {
    const start = run(createComboState(), [nearMiss]).combo;
    const step = run(start, [repeatContact]);
    expect(step.combo.count).toBe(1);
    expect(step.events).toEqual([]);
  });

  it('a hit with no streak emits nothing', () => {
    const step = run(createComboState(), [collision]);
    expect(step.events).toEqual([]);
    expect(step.bonusPoints).toBe(0);
  });

  it('does not mutate the previous state', () => {
    const start = createComboState();
    run(start, [nearMiss]);
    expect(start).toEqual({ count: 0, secondsSinceLast: 0, peak: 0 });
  });

  it('keeps a full run of capped near misses under the 5,000 score cap', () => {
    let combo = createComboState();
    let nearMissPoints = 0;
    for (let i = 0; i < NEAR_MISS.cap; i++) {
      const step = run(combo, [nearMiss]);
      combo = step.combo;
      nearMissPoints += SCORING.nearMissPoints + step.bonusPoints;
    }
    expect(nearMissPoints).toBeLessThanOrEqual(NEAR_MISS.cap * SCORING.nearMissPoints * COMBO.maxMultiplier);
    // finish + 180 s on the clock + every near miss at the best streak.
    expect(SCORING.finishPoints + 180 * SCORING.pointsPerSecondLeft + nearMissPoints).toBeLessThan(5000);
  });
});
