import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GHOST_MAX_SAMPLES,
  GHOST_SAMPLE_SECONDS,
  GHOST_STEPS_PER_SAMPLE,
  GhostRecorder,
  decodeGhost,
  ghostPoseAt,
  loadGhost,
  saveGhost,
  type GhostPose,
  type GhostTrack,
} from '../src/ghost';

const pose = (): GhostPose => ({ x: 0, y: 0, heading: 0, ended: false });

function record(points: { x: number; y: number; heading: number }[]): GhostRecorder {
  const recorder = new GhostRecorder();
  points.forEach((p, i) => recorder.record(i * GHOST_STEPS_PER_SAMPLE, p));
  return recorder;
}

describe('GhostRecorder', () => {
  it('samples only on boundaries, including step 0', () => {
    const recorder = new GhostRecorder();
    for (let step = 0; step <= 12; step++) recorder.record(step, { x: step, y: 0, heading: 0 });
    expect(recorder.sampleCount).toBe(3); // steps 0, 6, 12
  });

  it('stops recording at the sample cap', () => {
    const recorder = new GhostRecorder();
    for (let i = 0; i < GHOST_MAX_SAMPLES + 50; i++) {
      recorder.record(i * GHOST_STEPS_PER_SAMPLE, { x: 0, y: 0, heading: 0 });
    }
    expect(recorder.sampleCount).toBe(GHOST_MAX_SAMPLES);
  });

  it('delta-encodes: the first sample is absolute, the rest are differences', () => {
    const data = record([
      { x: 100, y: 5000, heading: 0 },
      { x: 102, y: 4990, heading: 0.05 },
    ]).toData();
    expect(data).toEqual({ v: 1, d: [100, 5000, 0, 2, -10, 5] });
  });
});

describe('decodeGhost', () => {
  it('round-trips a recorded run within quantisation error', () => {
    const points = Array.from({ length: 50 }, (_, i) => ({
      x: 360 + Math.sin(i / 5) * 40.4,
      y: 23_800 - i * 31.7,
      heading: Math.sin(i / 5) * 0.2,
    }));
    const track = decodeGhost(JSON.parse(JSON.stringify(record(points).toData())));
    expect(track).not.toBeNull();
    points.forEach((p, i) => {
      expect(Math.abs(track!.xs[i] - p.x)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(track!.ys[i] - p.y)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(track!.hs[i] - p.heading)).toBeLessThanOrEqual(0.005);
    });
    expect(track!.duration).toBeCloseTo(49 * GHOST_SAMPLE_SECONDS);
  });

  it.each([
    ['null', null],
    ['a string', 'ghost'],
    ['wrong version', { v: 2, d: [0, 0, 0, 0, 0, 0] }],
    ['no d', { v: 1 }],
    ['d not an array', { v: 1, d: 'abc' }],
    ['too short', { v: 1, d: [0, 0, 0] }],
    ['length not a multiple of 3', { v: 1, d: [0, 0, 0, 0, 0, 0, 1] }],
    ['non-numeric entry', { v: 1, d: [0, 0, 0, 0, 'x', 0] }],
    ['NaN entry', { v: 1, d: [0, 0, 0, 0, NaN, 0] }],
    ['oversized', { v: 1, d: new Array((GHOST_MAX_SAMPLES + 1) * 3).fill(0) }],
  ])('rejects %s', (_name, value) => {
    expect(decodeGhost(value)).toBeNull();
  });
});

describe('ghostPoseAt', () => {
  const track: GhostTrack = {
    xs: [0, 10, 10],
    ys: [100, 80, 60],
    hs: [0, 0.2, 0.2],
    duration: 2 * GHOST_SAMPLE_SECONDS,
  };

  it('returns the first sample at t <= 0', () => {
    expect(ghostPoseAt(track, -1, pose())).toMatchObject({ x: 0, y: 100, ended: false });
  });

  it('interpolates between samples', () => {
    const p = ghostPoseAt(track, GHOST_SAMPLE_SECONDS / 2, pose());
    expect(p.x).toBeCloseTo(5);
    expect(p.y).toBeCloseTo(90);
    expect(p.heading).toBeCloseTo(0.1);
    expect(p.ended).toBe(false);
  });

  it('holds the last sample and reports ended after the track', () => {
    expect(ghostPoseAt(track, track.duration, pose())).toMatchObject({ x: 10, y: 60, ended: true });
    expect(ghostPoseAt(track, 999, pose())).toMatchObject({ x: 10, y: 60, ended: true });
  });

  it('turns the short way round the angle wrap', () => {
    const wrap: GhostTrack = { xs: [0, 0], ys: [0, 0], hs: [3.1, -3.1], duration: GHOST_SAMPLE_SECONDS };
    const p = ghostPoseAt(wrap, GHOST_SAMPLE_SECONDS / 2, pose());
    expect(Math.abs(Math.abs(p.heading) - Math.PI)).toBeLessThan(0.1);
  });

  it('writes into the supplied object', () => {
    const out = pose();
    expect(ghostPoseAt(track, 0, out)).toBe(out);
  });
});

describe('saveGhost / loadGhost', () => {
  afterEach(() => vi.unstubAllGlobals());

  const data = record([
    { x: 360, y: 23_800, heading: 0 },
    { x: 361, y: 23_780, heading: 0.01 },
  ]).toData();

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

  it('stores the best run per vehicle under mm.ghost.<vehicle>', () => {
    const store = stubStorage();
    saveGhost('car', null, data);
    expect(Object.keys(store)).toEqual(['mm.ghost.car']);
    expect(loadGhost('car', null)?.xs).toEqual([360, 361]);
    expect(loadGhost('motorcycle', null)).toBeNull();
  });

  it('keeps the daily ghost separate and only returns it for the same day', () => {
    const store = stubStorage();
    saveGhost('car', 500, data);
    expect(Object.keys(store)).toEqual(['mm.ghost.daily.car']);
    expect(loadGhost('car', 500)).not.toBeNull();
    expect(loadGhost('car', 501)).toBeNull();
    expect(loadGhost('car', null)).toBeNull();
  });

  it('returns null for corrupt stored data', () => {
    stubStorage({ 'mm.ghost.car': '{"v":1,"d":[1,2]}' });
    expect(loadGhost('car', null)).toBeNull();
    stubStorage({ 'mm.ghost.car': 'not json' });
    expect(loadGhost('car', null)).toBeNull();
  });

  it('does not throw when storage is blocked or full', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    });
    expect(() => saveGhost('car', null, data)).not.toThrow();
    expect(loadGhost('car', null)).toBeNull();
  });
});
