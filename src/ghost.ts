// Ghost of your best run: a translucent car that replays the saved path.
// Position samples, not input replay, so no second Sim runs (cheap on phones).
// Presentation/I-O layer; the sim never sees any of this.
import { SIM } from './sim/config';
import type { PlayableVehicleId } from './sim/types';
import * as storage from './storage';

// A sample every 6 fixed steps = 10 Hz at the 1/60 s step.
export const GHOST_STEPS_PER_SAMPLE = 6;
export const GHOST_SAMPLE_SECONDS = GHOST_STEPS_PER_SAMPLE * SIM.stepSeconds;
// 240 s of samples: above any run (180 s limit plus heat time penalties).
export const GHOST_MAX_SAMPLES = 2400;
const HEADING_SCALE = 100; // heading stored in 1/100 rad

/** Delta-encoded, integer-quantised track as stored: x, y, heading triples. */
export interface GhostData {
  v: 1;
  d: number[];
}

/** Decoded track, ready to play back. */
export interface GhostTrack {
  xs: number[];
  ys: number[];
  hs: number[];
  /** Seconds covered by the samples. */
  duration: number;
}

export interface GhostPose {
  x: number;
  y: number;
  heading: number;
  /** True once playback has passed the last sample. */
  ended: boolean;
}

/** Collects samples during a run. `record` must be called with every step count. */
export class GhostRecorder {
  private readonly raw: number[] = [];

  /** Pushes a sample when `stepCount` is on a sample boundary (0 included). */
  record(stepCount: number, player: { x: number; y: number; heading: number }): void {
    if (stepCount % GHOST_STEPS_PER_SAMPLE !== 0) return;
    if (this.raw.length >= GHOST_MAX_SAMPLES * 3) return;
    this.raw.push(Math.round(player.x), Math.round(player.y), Math.round(player.heading * HEADING_SCALE));
  }

  get sampleCount(): number {
    return this.raw.length / 3;
  }

  toData(): GhostData {
    const d: number[] = [];
    for (let i = 0; i < this.raw.length; i++) d.push(i < 3 ? this.raw[i] : this.raw[i] - this.raw[i - 3]);
    return { v: 1, d };
  }
}

/** Validates stored data and decodes it. Null for anything malformed. */
export function decodeGhost(value: unknown): GhostTrack | null {
  if (typeof value !== 'object' || value === null) return null;
  const { v, d } = value as { v?: unknown; d?: unknown };
  if (v !== 1 || !Array.isArray(d)) return null;
  if (d.length < 6 || d.length % 3 !== 0 || d.length > GHOST_MAX_SAMPLES * 3) return null;

  const xs: number[] = [];
  const ys: number[] = [];
  const hs: number[] = [];
  let x = 0;
  let y = 0;
  let h = 0;
  for (let i = 0; i < d.length; i += 3) {
    const dx = d[i];
    const dy = d[i + 1];
    const dh = d[i + 2];
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dh)) return null;
    x += dx;
    y += dy;
    h += dh;
    xs.push(x);
    ys.push(y);
    hs.push(h / HEADING_SCALE);
  }
  return { xs, ys, hs, duration: (xs.length - 1) * GHOST_SAMPLE_SECONDS };
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = (b - a) % (2 * Math.PI);
  if (diff > Math.PI) diff -= 2 * Math.PI;
  else if (diff < -Math.PI) diff += 2 * Math.PI;
  return a + diff * t;
}

/** Pose at `seconds` into the run, interpolated; writes into `out` to avoid allocating. */
export function ghostPoseAt(track: GhostTrack, seconds: number, out: GhostPose): GhostPose {
  const last = track.xs.length - 1;
  const position = Math.max(0, seconds) / GHOST_SAMPLE_SECONDS;
  if (position >= last) {
    out.x = track.xs[last];
    out.y = track.ys[last];
    out.heading = track.hs[last];
    out.ended = true;
    return out;
  }
  const i = Math.floor(position);
  const t = position - i;
  out.x = track.xs[i] + (track.xs[i + 1] - track.xs[i]) * t;
  out.y = track.ys[i] + (track.ys[i + 1] - track.ys[i]) * t;
  out.heading = lerpAngle(track.hs[i], track.hs[i + 1], t);
  out.ended = false;
  return out;
}

// Storage: `ghost.<vehicle>` is the best-ever run; `ghost.daily.<vehicle>`
// is today's best daily run and carries its day so a stale one is ignored.
interface StoredGhost extends GhostData {
  day?: number;
}

function key(vehicle: PlayableVehicleId, daily: boolean): string {
  return daily ? `ghost.daily.${vehicle}` : `ghost.${vehicle}`;
}

export function saveGhost(vehicle: PlayableVehicleId, dailyDay: number | null, data: GhostData): void {
  const stored: StoredGhost = dailyDay === null ? data : { ...data, day: dailyDay };
  storage.set<StoredGhost>(key(vehicle, dailyDay !== null), stored);
}

export function loadGhost(vehicle: PlayableVehicleId, dailyDay: number | null): GhostTrack | null {
  const stored = storage.get<StoredGhost | null>(key(vehicle, dailyDay !== null), null);
  if (stored === null) return null;
  if (dailyDay !== null && stored.day !== dailyDay) return null;
  return decodeGhost(stored);
}
