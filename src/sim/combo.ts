// §9 Streak combo: pure maths, kept separate from `sim.ts`.
import type { ComboState, SimEvent } from './types';
import { COMBO, SCORING } from './config';

export function createComboState(): ComboState {
  return { count: 0, secondsSinceLast: 0, peak: 0 };
}

/** Near-miss multiplier for a streak of `count` (1 for the first near miss). */
export function comboMultiplier(count: number): number {
  const raw = 1 + COMBO.multiplierStep * Math.max(0, count - 1);
  return Math.min(COMBO.maxMultiplier, raw);
}

export interface ComboStep {
  combo: ComboState;
  /** Points on top of the base near-miss points already scored per event. */
  bonusPoints: number;
  events: SimEvent[];
}

/**
 * Advances the streak by one step. `events` are this step's collision,
 * near-miss and fine events, in the order the sim produced them.
 * A real hit (scrape or worse, no zero-damage repeats) or a fine breaks the
 * streak; so does going COMBO.windowSeconds without a near miss.
 */
export function stepCombo(prev: ComboState, events: readonly SimEvent[], dt: number): ComboStep {
  const out: SimEvent[] = [];
  let count = prev.count;
  let secondsSinceLast = prev.secondsSinceLast;
  let peak = prev.peak;
  let bonusPoints = 0;

  if (count > 0) {
    secondsSinceLast += dt;
    if (secondsSinceLast > COMBO.windowSeconds) {
      out.push({ type: 'comboBroken', healthLost: 0, comboCount: count });
      count = 0;
      secondsSinceLast = 0;
    }
  }

  for (const event of events) {
    if (event.type === 'nearMiss') {
      count += 1;
      secondsSinceLast = 0;
      peak = Math.max(peak, count);
      const multiplier = comboMultiplier(count);
      bonusPoints += Math.round(SCORING.nearMissPoints * multiplier) - SCORING.nearMissPoints;
      out.push({ type: 'comboChanged', healthLost: 0, comboCount: count, comboMultiplier: multiplier });
    } else if (
      (event.type === 'vehicleCollision' && event.collisionClass !== undefined) ||
      event.type === 'fine'
    ) {
      if (count > 0) {
        out.push({ type: 'comboBroken', healthLost: 0, comboCount: count });
        count = 0;
        secondsSinceLast = 0;
      }
    }
  }

  return { combo: { count, secondsSinceLast, peak }, bonusPoints, events: out };
}
