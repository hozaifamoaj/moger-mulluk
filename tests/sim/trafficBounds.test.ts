import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Sim } from '../../src/sim/sim';
import { RouteMap, validateSegments } from '../../src/sim/map';
import { computeRoadEdges } from '../../src/sim/road';
import { SIM } from '../../src/sim/config';
import type { Input } from '../../src/sim/types';

const raw = JSON.parse(readFileSync('public/assets/maps/mohakhali-banani.json', 'utf8'));
const validated = validateSegments(raw);
if (!validated.valid) throw new Error(validated.errors.join('; '));
const map = new RouteMap(validated.segments);

describe('traffic stays on the player carriageway', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])('seed %i: no same-direction vehicle ever overlaps the footpath or divider', (seed) => {
    const sim = new Sim(seed, map);
    const gas: Input = { throttle: 1, brake: 0, steer: 0, horn: false };
    const violations: string[] = [];

    for (let step = 0; step < 60 * 90 && sim.state.runStatus === 'playing'; step++) {
      sim.step(SIM.stepSeconds, gas);
      for (const v of sim.state.traffic) {
        if (!v.active || v.direction !== 1) continue;
        // Each vehicle is checked against the road width of the segment it is in.
        const edges = computeRoadEdges(map.laneCountAt(v.y));
        const left = v.x - v.width / 2;
        const right = v.x + v.width / 2;
        if (left < edges.footpathPlayerRightX - 0.5 || right > edges.dividerLeftX + 0.5) {
          violations.push(`${v.type} x=${v.x.toFixed(1)} w=${v.width} at step ${step}`);
        }
      }
    }

    expect(violations.slice(0, 5)).toEqual([]);
  }, 60000);

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])('seed %i: same-direction vehicles never overlap each other', (seed) => {
    const sim = new Sim(seed, map);
    const gas: Input = { throttle: 1, brake: 0, steer: 0, horn: false };
    const overlaps: string[] = [];

    for (let step = 0; step < 60 * 90 && sim.state.runStatus === 'playing'; step++) {
      sim.step(SIM.stepSeconds, gas);
      const active = sim.state.traffic.filter((v) => v.active && v.direction === 1);
      for (let i = 0; i < active.length; i++) {
        for (let j = i + 1; j < active.length; j++) {
          const a = active[i];
          const b = active[j];
          const dx = Math.abs(a.x - b.x) - (a.width + b.width) / 2;
          const dy = Math.abs(a.y - b.y) - (a.length + b.length) / 2;
          if (dx < -1 && dy < -1) overlaps.push(`${a.type}/${b.type} at step ${step} (dx=${dx.toFixed(1)}, dy=${dy.toFixed(1)}) a=[${a.x.toFixed(0)},${a.y.toFixed(0)},v${a.speed.toFixed(0)},${a.sidewaysShift ? 'shift' : ''}${a.stopTimer > 0 ? 'stopped' : ''}] b=[${b.x.toFixed(0)},${b.y.toFixed(0)},v${b.speed.toFixed(0)},${b.sidewaysShift ? 'shift' : ''}${b.stopTimer > 0 ? 'stopped' : ''}] lanes=${map.laneCountAt(a.y)}`);
        }
      }
    }

    expect(overlaps.slice(0, 5)).toEqual([]);
  }, 60000);
});
