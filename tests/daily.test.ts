import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EMPTY_DAILY,
  dailySeed,
  dhakaDayNumber,
  getDaily,
  msUntilNextDay,
  recordDailyWin,
  saveDaily,
  todaysBest,
  visibleStreak,
} from '../src/daily';

const HOUR = 3_600_000;
// 2026-12-05 00:00 in Dhaka is 2026-12-04 18:00 UTC.
const DHAKA_MIDNIGHT = Date.UTC(2026, 11, 4, 18, 0, 0);

describe('dhakaDayNumber', () => {
  it('rolls over at Dhaka midnight, not UTC midnight', () => {
    const before = dhakaDayNumber(DHAKA_MIDNIGHT - 1);
    const at = dhakaDayNumber(DHAKA_MIDNIGHT);
    expect(at).toBe(before + 1);
    // UTC midnight is 06:00 Dhaka: same Dhaka day as the 18:00 UTC before it.
    expect(dhakaDayNumber(Date.UTC(2026, 11, 5, 0, 0, 0))).toBe(at);
  });

  it('is stable across the whole Dhaka day', () => {
    expect(dhakaDayNumber(DHAKA_MIDNIGHT + 23 * HOUR)).toBe(dhakaDayNumber(DHAKA_MIDNIGHT));
  });
});

describe('dailySeed', () => {
  it('is deterministic and a 32-bit unsigned integer', () => {
    const seed = dailySeed(20_000);
    expect(dailySeed(20_000)).toBe(seed);
    expect(Number.isInteger(seed)).toBe(true);
    expect(seed).toBeGreaterThanOrEqual(0);
    expect(seed).toBeLessThan(2 ** 32);
  });

  it('differs between consecutive days', () => {
    const seeds = new Set<number>();
    for (let day = 20_000; day < 20_100; day++) seeds.add(dailySeed(day));
    expect(seeds.size).toBe(100);
  });
});

describe('msUntilNextDay', () => {
  it('counts down to Dhaka midnight', () => {
    expect(msUntilNextDay(DHAKA_MIDNIGHT)).toBe(24 * HOUR);
    expect(msUntilNextDay(DHAKA_MIDNIGHT + 23 * HOUR)).toBe(HOUR);
  });
});

describe('recordDailyWin', () => {
  it('starts a streak of 1 on the first win', () => {
    const { state, isNewBest } = recordDailyWin(EMPTY_DAILY, 100, 'car', 1500);
    expect(isNewBest).toBe(true);
    expect(state).toEqual({ lastDay: 100, streak: 1, bestsDay: 100, bests: { car: 1500 } });
  });

  it('keeps the highest score per vehicle within a day', () => {
    let state = recordDailyWin(EMPTY_DAILY, 100, 'car', 1500).state;
    const lower = recordDailyWin(state, 100, 'car', 1200);
    expect(lower.isNewBest).toBe(false);
    expect(lower.state.bests.car).toBe(1500);
    state = recordDailyWin(lower.state, 100, 'motorcycle', 900).state;
    expect(state.bests).toEqual({ car: 1500, motorcycle: 900 });
    expect(recordDailyWin(state, 100, 'car', 1800).state.bests.car).toBe(1800);
  });

  it('does not double-count a streak for several wins on one day', () => {
    let state = recordDailyWin(EMPTY_DAILY, 100, 'car', 1000).state;
    state = recordDailyWin(state, 100, 'car', 1100).state;
    expect(state.streak).toBe(1);
  });

  it('extends the streak on consecutive days and resets after a gap', () => {
    let state = recordDailyWin(EMPTY_DAILY, 100, 'car', 1000).state;
    state = recordDailyWin(state, 101, 'car', 1000).state;
    state = recordDailyWin(state, 102, 'car', 1000).state;
    expect(state.streak).toBe(3);
    state = recordDailyWin(state, 105, 'car', 1000).state;
    expect(state.streak).toBe(1);
  });

  it('starts a fresh set of bests on a new day', () => {
    const day1 = recordDailyWin(EMPTY_DAILY, 100, 'car', 2000).state;
    const day2 = recordDailyWin(day1, 101, 'car', 900);
    expect(day2.isNewBest).toBe(true);
    expect(day2.state.bests).toEqual({ car: 900 });
  });

  it('does not mutate its input', () => {
    const before = recordDailyWin(EMPTY_DAILY, 100, 'car', 1000).state;
    const snapshot = JSON.parse(JSON.stringify(before)) as unknown;
    recordDailyWin(before, 100, 'car', 5000);
    expect(before).toEqual(snapshot);
  });
});

describe('visibleStreak and todaysBest', () => {
  const state = recordDailyWin(recordDailyWin(EMPTY_DAILY, 100, 'car', 1000).state, 101, 'car', 1400).state;

  it('shows the streak today and the day after, then drops it', () => {
    expect(visibleStreak(state, 101)).toBe(2);
    expect(visibleStreak(state, 102)).toBe(2);
    expect(visibleStreak(state, 103)).toBe(0);
    expect(visibleStreak(EMPTY_DAILY, 100)).toBe(0);
  });

  it("only reports today's best for today", () => {
    expect(todaysBest(state, 101, 'car')).toBe(1400);
    expect(todaysBest(state, 101, 'motorcycle')).toBeNull();
    expect(todaysBest(state, 102, 'car')).toBeNull();
  });
});

describe('getDaily / saveDaily', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubStorage(initial: Record<string, string> = {}) {
    const data = { ...initial };
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data[k] ?? null,
      setItem: (k: string, v: string) => {
        data[k] = v;
      },
    });
    return data;
  }

  it('round-trips through storage under the mm. prefix', () => {
    const data = stubStorage();
    const state = recordDailyWin(EMPTY_DAILY, 100, 'car', 1234).state;
    saveDaily(state);
    expect(Object.keys(data)).toEqual(['mm.daily']);
    expect(getDaily()).toEqual(state);
  });

  it('falls back to empty on missing or corrupt data', () => {
    stubStorage();
    expect(getDaily()).toEqual(EMPTY_DAILY);
    stubStorage({ 'mm.daily': '{"streak":"lots"}' });
    expect(getDaily()).toEqual(EMPTY_DAILY);
    stubStorage({ 'mm.daily': 'not json' });
    expect(getDaily()).toEqual(EMPTY_DAILY);
  });

  it('does not throw when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => saveDaily(EMPTY_DAILY)).not.toThrow();
    expect(getDaily()).toEqual(EMPTY_DAILY);
  });
});
