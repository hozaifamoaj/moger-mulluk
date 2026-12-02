// §5.5 Roadblocks: a fixed barrier across the player's carriageway with one
// gap. Built from two pooled static traffic slots (type 'barrier'), so the
// keep-distance rule makes traffic queue behind it and the existing player
// collision applies. No pursuit, no decisions: it just appears and stays.
import type { TrafficVehicleState } from './types';
import type { RouteMap } from './map';
import type { Rng } from './rng';
import { HEAT, RUN, TRAFFIC } from './config';
import { computeRoadEdges } from './road';

/**
 * §5.5: spawns a roadblock when heat is high enough, none exists, and the
 * spacing has passed. Returns true if one was placed this step. Draws a random
 * number (the gap position) only when it actually places one.
 */
export function trySpawnRoadblock(
  traffic: TrafficVehicleState[],
  rng: Rng,
  map: RouteMap,
  playerY: number,
  heatLevel: number,
  secondsSinceRoadblock: number,
): boolean {
  const cfg = HEAT.roadblock;
  if (heatLevel < cfg.minLevel) return false;
  if (secondsSinceRoadblock < cfg.spacingSeconds) return false;

  let free = 0;
  for (const v of traffic) {
    if (v.active && v.type === 'barrier') return false; // one at a time
    if (!v.active) free++;
  }
  if (free < 2) return false;

  const y = playerY - cfg.leadDistance;
  // §5.5: never in or within `finishExclusion` px of the finish zone.
  if (y < RUN.finish.length + cfg.finishExclusion) return false;

  // Wait for a clear stretch instead of overlapping existing traffic.
  const halfBarrier = TRAFFIC.barrier.length / 2;
  for (const v of traffic) {
    if (!v.active) continue;
    if (Math.abs(v.y - y) < halfBarrier + v.length / 2 + cfg.clearMargin) return false;
  }

  // Not across a lane-count change (the 3-to-2 merge would move the pieces).
  const lanes = map.laneCountAt(y);
  if (map.laneCountAt(y - cfg.mergeClearance) !== lanes || map.laneCountAt(y + cfg.mergeClearance) !== lanes) {
    return false;
  }

  const edges = computeRoadEdges(lanes);
  const left = edges.footpathPlayerRightX;
  const right = edges.dividerLeftX;
  const halfGap = cfg.gapWidth / 2;
  const gapX = rng.range(left + halfGap + cfg.gapMargin, right - halfGap - cfg.gapMargin);

  let placed = 0;
  for (const slot of traffic) {
    if (slot.active) continue;
    const from = placed === 0 ? left : gapX + halfGap;
    const to = placed === 0 ? gapX - halfGap : right;
    activateBarrierPiece(slot, (from + to) / 2, y, to - from);
    placed++;
    if (placed === 2) break;
  }
  return true;
}

function activateBarrierPiece(slot: TrafficVehicleState, x: number, y: number, width: number): void {
  slot.active = true;
  slot.type = 'barrier';
  slot.x = x;
  slot.y = y;
  slot.speed = 0;
  slot.cruiseSpeed = 0;
  slot.width = width;
  slot.length = TRAFFIC.barrier.length;
  slot.stopTimer = 0;
  slot.sidewaysShift = null;
  slot.drift = null;
  slot.direction = 1;
  slot.lastBusStopY = null;
  slot.nearMissGiven = true; // a barrier never gives a near miss
  slot.contactTimer = 0;
}
