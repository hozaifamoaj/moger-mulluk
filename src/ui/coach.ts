// Guided first run: short, dismissible hints that appear once, when the
// situation they explain comes up. They only read sim state; they never pause
// the sim or change a rule. Presentation layer (no Phaser here, so it is
// unit-testable).
import { HORN, RUN } from '../sim/config';
import type { TrafficVehicleState } from '../sim/types';
import * as storage from '../storage';
import type { StringKey } from './strings';

export type HintId = 'drive' | 'crossing' | 'busStop' | 'horn' | 'finish' | 'lowHealth' | 'nearMiss';

// Earlier in the list wins when several apply at once.
export const HINT_PRIORITY: readonly HintId[] = ['drive', 'crossing', 'busStop', 'horn', 'finish', 'lowHealth', 'nearMiss'];

// Presentation-only tunables (the sim never reads these).
export const COACH = {
  hintSeconds: 5, // longest a hint stays up
  minShownSeconds: 2.5, // shortest, even if what it explains is already past (long enough to read)
  gapSeconds: 1, // pause between two hints
  driveStallSeconds: 1.5, // not moving this long after GO -> "hold W"
  driveStallSpeed: 30, // px/s: below this counts as not moving
  lookAheadPx: 900, // how far ahead a bus stop / crossing triggers its hint (~2 s at top speed)
  hornAheadPx: HORN.aheadDistance + 120, // a rickshaw this close ahead: honking range is almost here
  finishAheadPx: 500, // distance before the finish zone that triggers its hint
  lowHealthFraction: 0.35,
} as const;

export interface HintContext {
  elapsedSeconds: number;
  maxSpeedReached: number;
  healthFraction: number;
  nearMissCount: number;
  rickshawAhead: boolean;
  busStopAhead: boolean;
  crossingAhead: boolean;
  finishAhead: boolean;
}

function applies(id: HintId, ctx: HintContext): boolean {
  switch (id) {
    case 'drive':
      return ctx.elapsedSeconds >= COACH.driveStallSeconds && ctx.maxSpeedReached < COACH.driveStallSpeed;
    case 'crossing':
      return ctx.crossingAhead;
    case 'busStop':
      return ctx.busStopAhead;
    case 'horn':
      return ctx.rickshawAhead;
    case 'finish':
      return ctx.finishAhead;
    case 'lowHealth':
      return ctx.healthFraction > 0 && ctx.healthFraction < COACH.lowHealthFraction;
    case 'nearMiss':
      return ctx.nearMissCount > 0;
  }
}

/** The hint to show now: the highest-priority one that applies and has not been seen. */
export function chooseHint(ctx: HintContext, seen: ReadonlySet<HintId>): HintId | null {
  for (const id of HINT_PRIORITY) {
    if (!seen.has(id) && applies(id, ctx)) return id;
  }
  return null;
}

interface CoachState {
  elapsedSeconds: number;
  nearMissCount: number;
  player: { x: number; y: number; health: number; speed: number };
  traffic: readonly TrafficVehicleState[];
}

interface CoachMap {
  readonly busStops: readonly number[];
  readonly crossings: readonly { y: number; overbridge: boolean }[];
}

/** Reads what the hints need from the sim state. The player drives toward decreasing y. */
export function buildContext(
  state: CoachState,
  map: CoachMap,
  maxHealth: number,
  maxSpeedReached: number,
): HintContext {
  const { player } = state;
  const ahead = (y: number, from: number, to: number): boolean => player.y - y >= from && player.y - y <= to;

  let rickshawAhead = false;
  for (const v of state.traffic) {
    if (!v.active || v.type !== 'rickshaw') continue;
    if (!ahead(v.y, 0, COACH.hornAheadPx)) continue;
    if (Math.abs(v.x - player.x) <= HORN.width / 2 + v.width / 2) {
      rickshawAhead = true;
      break;
    }
  }

  return {
    elapsedSeconds: state.elapsedSeconds,
    maxSpeedReached,
    healthFraction: player.health / maxHealth,
    nearMissCount: state.nearMissCount,
    rickshawAhead,
    busStopAhead: map.busStops.some((y) => ahead(y, 50, COACH.lookAheadPx)),
    // Overbridge zones count too: only some people use the bridge, the rest cross the road
    // (and the real route's only crossing zone is an overbridge one).
    crossingAhead: map.crossings.some((c) => ahead(c.y, 50, COACH.lookAheadPx)),
    finishAhead: player.y > 0 && player.y < RUN.finish.length + COACH.finishAheadPx,
  };
}

/** Which string to show. Two hints mention a control, so touch players get their own wording. */
export function hintStringKey(id: HintId, touch: boolean): StringKey {
  switch (id) {
    case 'drive':
      return touch ? 'hintDriveTouch' : 'hintDrive';
    case 'horn':
      return touch ? 'hintHornTouch' : 'hintHorn';
    case 'crossing':
      return 'hintCrossing';
    case 'busStop':
      return 'hintBusStop';
    case 'finish':
      return 'hintFinish';
    case 'lowHealth':
      return 'hintLowHealth';
    case 'nearMiss':
      return 'hintNearMiss';
  }
}

/** Decides which hint is on screen. Time is sim time in seconds, so it stops when the game pauses. */
export class Coach {
  private current: HintId | null = null;
  private shownAt = 0;
  private lastEndedAt = -Infinity;
  private maxSpeedReached = 0;
  private readonly seen: Set<HintId>;

  constructor(
    seen: readonly HintId[],
    private readonly enabled: boolean,
    private readonly onSeenChanged: (seen: HintId[]) => void,
  ) {
    this.seen = new Set(seen);
  }

  /** Call once per frame while playing. Returns the hint to show, or null. */
  update(state: CoachState, map: CoachMap, maxHealth: number, now: number): HintId | null {
    if (!this.enabled) return null;
    this.maxSpeedReached = Math.max(this.maxSpeedReached, Math.abs(state.player.speed));
    const ctx = buildContext(state, map, maxHealth, this.maxSpeedReached);

    if (this.current !== null) {
      const shownFor = now - this.shownAt;
      const timedOut = shownFor >= COACH.hintSeconds;
      const stale = shownFor >= COACH.minShownSeconds && !applies(this.current, ctx);
      if (timedOut || stale) {
        this.current = null;
        this.lastEndedAt = now;
      }
    }

    if (this.current === null && now - this.lastEndedAt >= COACH.gapSeconds) {
      const next = chooseHint(ctx, this.seen);
      if (next !== null) {
        this.current = next;
        this.shownAt = now;
        // Counted as seen the moment it appears, so it never comes back.
        this.seen.add(next);
        this.onSeenChanged([...this.seen]);
      }
    }
    return this.current;
  }
}

// ---- Which hints the player has already seen (mm.coach) ----

const COACH_KEY = 'coach';

export function loadSeenHints(): HintId[] {
  const stored = storage.get<unknown>(COACH_KEY, []);
  if (!Array.isArray(stored)) return [];
  return stored.filter((id): id is HintId => HINT_PRIORITY.includes(id as HintId));
}

export function saveSeenHints(seen: HintId[]): void {
  storage.set<HintId[]>(COACH_KEY, seen);
}
