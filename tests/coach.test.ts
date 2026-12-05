import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COACH,
  Coach,
  HINT_PRIORITY,
  buildContext,
  chooseHint,
  hintStringKey,
  loadSeenHints,
  saveSeenHints,
  type HintContext,
  type HintId,
} from '../src/ui/coach';
import { RUN } from '../src/sim/config';
import type { TrafficVehicleState } from '../src/sim/types';
import { t } from '../src/ui/strings';

const idle: HintContext = {
  elapsedSeconds: 10,
  maxSpeedReached: 200,
  healthFraction: 1,
  nearMissCount: 0,
  rickshawAhead: false,
  busStopAhead: false,
  crossingAhead: false,
  finishAhead: false,
};
const none = new Set<HintId>();

function vehicle(overrides: Partial<TrafficVehicleState>): TrafficVehicleState {
  return { active: true, type: 'rickshaw', x: 360, y: 900, width: 30, length: 60, ...overrides } as TrafficVehicleState;
}

describe('chooseHint', () => {
  it('shows nothing when nothing applies', () => {
    expect(chooseHint(idle, none)).toBeNull();
  });

  it.each<[HintId, Partial<HintContext>]>([
    ['drive', { elapsedSeconds: COACH.driveStallSeconds, maxSpeedReached: 0 }],
    ['crossing', { crossingAhead: true }],
    ['busStop', { busStopAhead: true }],
    ['horn', { rickshawAhead: true }],
    ['finish', { finishAhead: true }],
    ['lowHealth', { healthFraction: 0.2 }],
    ['nearMiss', { nearMissCount: 1 }],
  ])('picks %s when its situation comes up', (id, change) => {
    expect(chooseHint({ ...idle, ...change }, none)).toBe(id);
  });

  it('does not say "hold W" to a player who is already moving or has just started', () => {
    expect(chooseHint({ ...idle, elapsedSeconds: 0.5, maxSpeedReached: 0 }, none)).toBeNull();
    expect(chooseHint({ ...idle, elapsedSeconds: 5, maxSpeedReached: COACH.driveStallSpeed }, none)).toBeNull();
  });

  it('does not warn about low health at zero health', () => {
    expect(chooseHint({ ...idle, healthFraction: 0 }, none)).toBeNull();
  });

  it('follows the priority order when several apply', () => {
    const everything: HintContext = {
      elapsedSeconds: 10,
      maxSpeedReached: 0,
      healthFraction: 0.1,
      nearMissCount: 3,
      rickshawAhead: true,
      busStopAhead: true,
      crossingAhead: true,
      finishAhead: true,
    };
    const seen = new Set<HintId>();
    const order: HintId[] = [];
    for (let i = 0; i < HINT_PRIORITY.length; i++) {
      const next = chooseHint(everything, seen);
      expect(next).not.toBeNull();
      order.push(next!);
      seen.add(next!);
    }
    expect(order).toEqual([...HINT_PRIORITY]);
    expect(chooseHint(everything, seen)).toBeNull();
  });

  it('never repeats a seen hint', () => {
    expect(chooseHint({ ...idle, crossingAhead: true }, new Set<HintId>(['crossing']))).toBeNull();
  });
});

describe('buildContext', () => {
  const map = { busStops: [5000], crossings: [{ y: 4000, overbridge: false }, { y: 3000, overbridge: true }] };
  const base = { elapsedSeconds: 3, nearMissCount: 0 };
  const at = (y: number, extra: Partial<{ x: number; health: number; speed: number }> = {}) => ({
    x: 360,
    y,
    health: 100,
    speed: 0,
    ...extra,
  });

  it('sees a bus stop ahead but not behind or too far', () => {
    const ctx = (y: number) => buildContext({ ...base, player: at(y), traffic: [] }, map, 100, 0);
    expect(ctx(5000 + COACH.lookAheadPx - 10).busStopAhead).toBe(true);
    expect(ctx(5000 + COACH.lookAheadPx + 50).busStopAhead).toBe(false);
    expect(ctx(5000 - 100).busStopAhead).toBe(false); // already passed
  });

  it('warns about crossing zones, overbridge ones included, but only ahead of the player', () => {
    const ctx = (y: number) => buildContext({ ...base, player: at(y), traffic: [] }, map, 100, 0);
    expect(ctx(4200).crossingAhead).toBe(true);
    expect(ctx(3200).crossingAhead).toBe(true);
    expect(ctx(2900).crossingAhead).toBe(false); // already past both zones
  });

  it('sees a rickshaw only inside honking range, in front, in the horn zone width', () => {
    const ctx = (v: TrafficVehicleState) => buildContext({ ...base, player: at(1000), traffic: [v] }, map, 100, 0);
    expect(ctx(vehicle({ y: 1000 - COACH.hornAheadPx + 20 })).rickshawAhead).toBe(true);
    expect(ctx(vehicle({ y: 1000 - COACH.hornAheadPx - 50 })).rickshawAhead).toBe(false); // too far
    expect(ctx(vehicle({ y: 1100 })).rickshawAhead).toBe(false); // behind
    expect(ctx(vehicle({ y: 900, x: 360 + 200 })).rickshawAhead).toBe(false); // other lane
    expect(ctx(vehicle({ y: 900, type: 'bus' })).rickshawAhead).toBe(false);
    expect(ctx(vehicle({ y: 900, active: false })).rickshawAhead).toBe(false);
  });

  it('sees the finish zone coming, but not once the route is over', () => {
    const ctx = (y: number) => buildContext({ ...base, player: at(y), traffic: [] }, map, 100, 0);
    expect(ctx(RUN.finish.length + 100).finishAhead).toBe(true);
    expect(ctx(RUN.finish.length + COACH.finishAheadPx + 100).finishAhead).toBe(false);
  });

  it('turns health into a fraction', () => {
    expect(buildContext({ ...base, player: at(9000, { health: 25 }), traffic: [] }, map, 100, 0).healthFraction).toBe(0.25);
  });
});

describe('Coach', () => {
  const map = { busStops: [] as number[], crossings: [{ y: 4000, overbridge: false }] };
  const state = (y: number, speed = 100) => ({
    elapsedSeconds: 10,
    nearMissCount: 0,
    player: { x: 360, y, health: 100, speed },
    traffic: [] as TrafficVehicleState[],
  });
  const nearCrossing = 4200;
  const farFromEverything = 9000;

  function makeCoach(seen: HintId[] = [], enabled = true) {
    const saved: HintId[][] = [];
    const coach = new Coach(seen, enabled, (s) => saved.push(s));
    return { coach, saved };
  }

  it('shows a hint when its situation comes up and saves it as seen', () => {
    const { coach, saved } = makeCoach();
    expect(coach.update(state(farFromEverything), map, 100, 0)).toBeNull();
    expect(coach.update(state(nearCrossing), map, 100, 1)).toBe('crossing');
    expect(saved).toEqual([['crossing']]);
  });

  it('keeps the hint up until it times out, then never shows it again', () => {
    const { coach } = makeCoach();
    coach.update(state(nearCrossing), map, 100, 0);
    expect(coach.update(state(nearCrossing), map, 100, COACH.hintSeconds - 0.1)).toBe('crossing');
    expect(coach.update(state(nearCrossing), map, 100, COACH.hintSeconds + 0.1)).toBeNull();
    expect(coach.update(state(nearCrossing), map, 100, 100)).toBeNull();
  });

  it('drops a hint early once the situation has passed, but not before the minimum time', () => {
    const { coach } = makeCoach();
    coach.update(state(nearCrossing), map, 100, 0);
    expect(coach.update(state(farFromEverything), map, 100, COACH.minShownSeconds - 0.5)).toBe('crossing');
    expect(coach.update(state(farFromEverything), map, 100, COACH.minShownSeconds + 0.1)).toBeNull();
  });

  it('waits a gap between hints', () => {
    const { coach } = makeCoach();
    coach.update(state(nearCrossing), map, 100, 0);
    const endsAt = COACH.minShownSeconds + 0.1;
    coach.update(state(farFromEverything), map, 100, endsAt); // the crossing hint ends here
    const nearMiss = { ...state(farFromEverything), nearMissCount: 1 };
    expect(coach.update(nearMiss, map, 100, endsAt + COACH.gapSeconds - 0.5)).toBeNull();
    expect(coach.update(nearMiss, map, 100, endsAt + COACH.gapSeconds + 0.1)).toBe('nearMiss');
  });

  it('skips hints already seen in earlier runs', () => {
    const { coach, saved } = makeCoach(['crossing']);
    expect(coach.update(state(nearCrossing), map, 100, 1)).toBeNull();
    expect(saved).toEqual([]);
  });

  it('shows nothing when hints are turned off', () => {
    const { coach, saved } = makeCoach([], false);
    expect(coach.update(state(nearCrossing), map, 100, 1)).toBeNull();
    expect(saved).toEqual([]);
  });

  it('tells a player who has not moved how to drive, and tracks their top speed', () => {
    const { coach } = makeCoach();
    expect(coach.update({ ...state(farFromEverything, 0), elapsedSeconds: 2 }, map, 100, 2)).toBe('drive');
    const moving = makeCoach().coach;
    moving.update({ ...state(farFromEverything, 200), elapsedSeconds: 1 }, map, 100, 1);
    expect(moving.update({ ...state(farFromEverything, 0), elapsedSeconds: 5 }, map, 100, 5)).toBeNull();
  });
});

describe('hintStringKey', () => {
  it('gives every hint a string in English and Bangla, touch variants included', () => {
    for (const id of HINT_PRIORITY) {
      for (const touch of [false, true]) {
        const key = hintStringKey(id, touch);
        expect(t(key, 'en').length).toBeGreaterThan(0);
        expect(t(key, 'bn').length).toBeGreaterThan(0);
        expect(/[ঀ-৿]/.test(t(key, 'bn'))).toBe(true);
      }
    }
  });

  it('uses different wording for touch where a control is named', () => {
    expect(hintStringKey('drive', true)).not.toBe(hintStringKey('drive', false));
    expect(hintStringKey('horn', true)).not.toBe(hintStringKey('horn', false));
    expect(hintStringKey('crossing', true)).toBe(hintStringKey('crossing', false));
  });
});

describe('loadSeenHints / saveSeenHints', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubStorage(initial: Record<string, string> = {}) {
    const store = { ...initial };
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
    });
    return store;
  }

  it('round-trips under the mm. prefix', () => {
    const store = stubStorage();
    saveSeenHints(['drive', 'horn']);
    expect(Object.keys(store)).toEqual(['mm.coach']);
    expect(loadSeenHints()).toEqual(['drive', 'horn']);
  });

  it('ignores unknown ids and non-array data', () => {
    stubStorage({ 'mm.coach': '["drive","nonsense",7]' });
    expect(loadSeenHints()).toEqual(['drive']);
    stubStorage({ 'mm.coach': '{"a":1}' });
    expect(loadSeenHints()).toEqual([]);
    stubStorage({ 'mm.coach': 'not json' });
    expect(loadSeenHints()).toEqual([]);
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
    expect(() => saveSeenHints(['drive'])).not.toThrow();
    expect(loadSeenHints()).toEqual([]);
  });
});
