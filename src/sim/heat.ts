// §3.6 Heat: pure heat maths, kept separate from `sim.ts`. No randomness and
// no browser APIs (CLAUDE.md rule 2); police and roadblock spawning live in
// spawner.ts / roadblock.ts and only read the level from here.
import type { HeatState, SimEvent } from './types';
import { HEAT } from './config';

export function createHeatState(): HeatState {
  return {
    value: 0,
    level: 0,
    peakLevel: 0,
    secondsSinceHeat: 0,
    timePenaltyCooldown: 0,
    secondsSinceFine: HEAT.fineMinGapSeconds,
    secondsSinceRoadblock: HEAT.roadblock.spacingSeconds,
    hornHeld: false,
  };
}

/** §3.6: the level (0-5) for a heat value. */
export function levelForValue(value: number): number {
  let level = 0;
  for (let i = 1; i < HEAT.levelThresholds.length; i++) {
    if (value >= HEAT.levelThresholds[i]) level = i;
  }
  return level;
}

/** §3.6: fine multiplier for a level. */
export function fineMultiplier(level: number): number {
  return HEAT.fineMultipliers[Math.min(Math.max(level, 0), HEAT.maxLevel)];
}

/** §3.6 / §9: points for one fine at a level: -100 x multiplier, rounded to the nearest 5. */
export function fineAmount(level: number, baseFine: number): number {
  const raw = baseFine * fineMultiplier(level);
  return Math.round(raw / HEAT.fineRoundTo) * HEAT.fineRoundTo;
}

/** §3.6: heat added by one event (0 for events that are not heat sources). */
export function heatForEvent(event: SimEvent): number {
  if (event.type === 'fine') return event.inPoliceZone ? HEAT.sources.fineInPoliceZone : 0;
  if (event.type === 'vehicleCollision') {
    if (event.collisionClass === 'scrape') return HEAT.sources.scrape;
    if (event.collisionClass === 'collision') return HEAT.sources.collision;
    if (event.collisionClass === 'highSpeed') return HEAT.sources.highSpeedCollision;
  }
  return 0;
}

export interface HeatStepInput {
  dt: number;
  // This step's sim events (fines, vehicle collisions).
  events: readonly SimEvent[];
  // True while on the footpath / wrong side OUTSIDE a police zone.
  outsideZoneViolation: boolean;
  // True if the horn was newly pressed while it was on cooldown.
  hornPressedDuringCooldown: boolean;
  // True if a fine was issued this step (resets the fine rate limit).
  fineIssued: boolean;
  horn: boolean;
}

export interface HeatStepResult {
  heat: HeatState;
  events: SimEvent[];
  // Seconds to add to the elapsed timer this step (§3.6 time penalty).
  timePenalty: number;
}

/**
 * §3.6: adds heat from this step's events, decays it, and works out level
 * changes and the time penalty. Returns a new HeatState.
 */
export function stepHeat(previous: HeatState, input: HeatStepInput): HeatStepResult {
  const { dt } = input;
  let added = 0;
  for (const event of input.events) added += heatForEvent(event);
  if (input.outsideZoneViolation) added += HEAT.sources.outsideZonePerSecond * dt;
  if (input.hornPressedDuringCooldown) added += HEAT.sources.hornDuringCooldown;

  let value = previous.value;
  let secondsSinceHeat = previous.secondsSinceHeat + dt;
  if (added > 0) {
    value += added;
    secondsSinceHeat = 0;
  } else if (secondsSinceHeat >= HEAT.decayGraceSeconds) {
    value -= HEAT.decayPerSecond * dt;
  }
  value = Math.min(HEAT.maxValue, Math.max(0, value));

  const level = levelForValue(value);
  const events: SimEvent[] = [];
  let timePenalty = 0;
  let timePenaltyCooldown = Math.max(0, previous.timePenaltyCooldown - dt);

  if (level !== previous.level) {
    events.push({ type: 'heatChanged', healthLost: 0, heatLevel: level, previousHeatLevel: previous.level });
    if (level > previous.level && level >= HEAT.timePenaltyMinLevel && timePenaltyCooldown <= 0) {
      timePenalty = HEAT.timePenaltySeconds;
      timePenaltyCooldown = HEAT.timePenaltyCooldownSeconds;
      events.push({ type: 'timePenalty', healthLost: 0, penaltySeconds: timePenalty });
    }
  }

  return {
    heat: {
      value,
      level,
      peakLevel: Math.max(previous.peakLevel, level),
      secondsSinceHeat,
      timePenaltyCooldown,
      secondsSinceFine: input.fineIssued ? 0 : previous.secondsSinceFine + dt,
      secondsSinceRoadblock: previous.secondsSinceRoadblock + dt,
      hornHeld: input.horn,
    },
    events,
    timePenalty,
  };
}

/** §9: points lost for the peak heat level reached, applied once at the finish. */
export function heatPenaltyForPeak(peakLevel: number): number {
  return peakLevel * HEAT.penaltyPerPeakLevel;
}
