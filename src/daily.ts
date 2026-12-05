// Daily challenge: one shared seed per day, so every player drives the same
// traffic. Presentation/I-O layer (reads the clock, uses storage); the sim
// only ever sees the resulting seed number.
import type { PlayableVehicleId } from './sim/types';
import * as storage from './storage';

const DAILY_KEY = 'daily';
const MS_PER_DAY = 86_400_000;
// The day rolls over at midnight in Dhaka (UTC+6, no daylight saving).
const DHAKA_OFFSET_MS = 6 * 3_600_000;

export interface DailyState {
  /** Day number of the last finished daily run (null = never). */
  lastDay: number | null;
  /** Consecutive days with a finished daily run, ending at `lastDay`. */
  streak: number;
  /** Day number that `bests` belongs to. */
  bestsDay: number | null;
  /** Best score that day, per vehicle. */
  bests: Partial<Record<PlayableVehicleId, number>>;
}

export const EMPTY_DAILY: DailyState = { lastDay: null, streak: 0, bestsDay: null, bests: {} };

/** Whole days since the epoch, in Dhaka time. */
export function dhakaDayNumber(epochMs: number): number {
  return Math.floor((epochMs + DHAKA_OFFSET_MS) / MS_PER_DAY);
}

/** Stable, well-mixed 32-bit seed for a day. Everyone gets the same one. */
export function dailySeed(day: number): number {
  let h = Math.imul(day ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Milliseconds until the next Dhaka midnight. */
export function msUntilNextDay(epochMs: number): number {
  return (dhakaDayNumber(epochMs) + 1) * MS_PER_DAY - DHAKA_OFFSET_MS - epochMs;
}

/** Streak to show for `today`: a streak that missed yesterday is over. */
export function visibleStreak(state: DailyState, today: number): number {
  if (state.lastDay === null) return 0;
  return state.lastDay >= today - 1 ? state.streak : 0;
}

/** Today's best score for a vehicle, or null if none yet. */
export function todaysBest(state: DailyState, today: number, vehicle: PlayableVehicleId): number | null {
  if (state.bestsDay !== today) return null;
  return state.bests[vehicle] ?? null;
}

/** Records a finished daily run. Pure: returns the new state. */
export function recordDailyWin(
  state: DailyState,
  today: number,
  vehicle: PlayableVehicleId,
  score: number,
): { state: DailyState; isNewBest: boolean } {
  const bests = state.bestsDay === today ? { ...state.bests } : {};
  const previous = bests[vehicle];
  const isNewBest = previous === undefined || score > previous;
  if (isNewBest) bests[vehicle] = score;

  let streak = state.streak;
  if (state.lastDay !== today) streak = state.lastDay === today - 1 ? state.streak + 1 : 1;

  return { state: { lastDay: today, streak, bestsDay: today, bests }, isNewBest };
}

function isValid(value: unknown): value is DailyState {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    (v.lastDay === null || Number.isFinite(v.lastDay)) &&
    Number.isFinite(v.streak) &&
    (v.bestsDay === null || Number.isFinite(v.bestsDay)) &&
    typeof v.bests === 'object' &&
    v.bests !== null
  );
}

export function getDaily(): DailyState {
  const stored = storage.get<unknown>(DAILY_KEY, EMPTY_DAILY);
  return isValid(stored) ? stored : EMPTY_DAILY;
}

export function saveDaily(state: DailyState): void {
  storage.set<DailyState>(DAILY_KEY, state);
}
