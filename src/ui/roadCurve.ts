// Presentation-only road curvature. The simulation drives on a straight road
// (x across, y along the route); to get the winding feel of a racing game the
// scene draws every world object shifted sideways by `roadCurveX(y)` and turns
// vehicles to follow the road's heading. Nothing in src/sim/ knows about it, so
// the sim stays deterministic and a car that holds its lane stays on the road.

const CURVE = {
  amplitude: 240, // px: furthest the road centreline strays from straight
  longWavelength: 1100, // px of route per radian, for the wide, slow bends
  shortWavelength: 560, // px of route per radian, for the quicker S-bends
  longWeight: 0.6,
  shortWeight: 0.4,
  shortPhase: 1.3,
  taper: 1800, // px: the road is straight at the start line and the finish, easing into the bends
  slopeProbe: 1, // px either side when measuring the road's direction
} as const;

function smoothstep(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

/** Sideways shift of the road centreline at sim y, for a route `totalLength` px long. */
export function roadCurveX(y: number, totalLength: number): number {
  const progress = Math.min(totalLength, Math.max(0, totalLength - y));
  const envelope = smoothstep(progress / CURVE.taper) * smoothstep((totalLength - progress) / CURVE.taper);
  const wave =
    CURVE.longWeight * Math.sin(progress / CURVE.longWavelength) +
    CURVE.shortWeight * Math.sin(progress / CURVE.shortWavelength + CURVE.shortPhase);
  return CURVE.amplitude * envelope * wave;
}

/** Rotation (radians) for something driving toward decreasing y so that it follows the bend. */
export function roadHeading(y: number, totalLength: number): number {
  const slope =
    (roadCurveX(y + CURVE.slopeProbe, totalLength) - roadCurveX(y - CURVE.slopeProbe, totalLength)) /
    (2 * CURVE.slopeProbe);
  return -Math.atan(slope);
}
