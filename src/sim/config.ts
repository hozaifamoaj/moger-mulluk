// §12.8 Display: logical resolution, scaled to fit.
export const DISPLAY = {
  width: 720,
  height: 1280,
} as const;

// Presentation-only unit conversion: the sim works in px and px/s, players read
// km/h. 0.3 puts the car's 420 px/s top speed at ~126 km/h. TODO(tune)
export const DISPLAY_UNITS = {
  kmhPerPxPerSecond: 0.3,
} as const;

// §12.6 Saved data: every localStorage key is prefixed with this.
export const STORAGE_PREFIX = 'mm.';

// §12.4 Game loop: fixed simulation step, and the cap on accumulated frame
// time after a long pause (e.g. a hidden tab) so the sim doesn't try to
// "catch up" through thousands of steps at once.
export const SIM = {
  stepSeconds: 1 / 60,
  maxFrameDeltaMs: 250,
} as const;

// §4.2 Vehicles: provisional values, starting points for playtesting.
// `braking` and `reverseMax` are not given in §4.2's table (only maxSpeed,
// acceleration, steering and size/health are specified there) — these two
// are guesses pending tuning.
export const VEHICLES = {
  car: {
    id: 'car',
    name: 'Car',
    maxSpeed: 420, // px/s
    reverseMax: 168, // px/s — TODO(tune): not given in §4.2; set to 40% of maxSpeed
    acceleration: 260, // px/s²
    braking: 520, // px/s² — TODO(tune): not given in §4.2; set to 2x acceleration
    steerRate: 150, // deg/s
    width: 36, // px
    length: 72, // px
    health: 100,
    footpathAllowed: false, // §3.4: the car cannot mount the kerb
  },
  motorcycle: {
    id: 'motorcycle',
    name: 'Motorcycle',
    maxSpeed: 480, // px/s
    reverseMax: 192, // px/s — TODO(tune): not given in §4.2; set to 40% of maxSpeed, same ratio as the car
    acceleration: 380, // px/s²
    braking: 520, // px/s² — TODO(tune): not given in §4.2; same guess as the car pending tuning
    steerRate: 220, // deg/s
    width: 22, // px — spec §4.2 says 14; widened because it was too small to see (feedback)
    length: 56, // px — spec §4.2 says 40 (feedback)
    health: 40,
    footpathAllowed: true, // §3.4: the motorcycle may ride onto the footpath
  },
  // Dhaka-themed playable vehicles (feedback). The spec lists CNG/bus as
  // "Later" (§2) and gives no stats, so everything below is TODO(tune). Sizes
  // match the same vehicles' traffic versions in TRAFFIC.
  cng: {
    id: 'cng',
    name: 'CNG',
    maxSpeed: 330, // px/s — TODO(tune)
    reverseMax: 132, // px/s — 40% of maxSpeed
    acceleration: 240, // px/s² — TODO(tune)
    braking: 480, // px/s² — TODO(tune)
    steerRate: 170, // deg/s — TODO(tune)
    width: 32, // px
    length: 56, // px
    health: 70, // TODO(tune)
    footpathAllowed: false,
  },
  rickshaw: {
    id: 'rickshaw',
    name: 'Rickshaw',
    maxSpeed: 240, // px/s — TODO(tune)
    reverseMax: 96, // px/s — 40% of maxSpeed
    acceleration: 130, // px/s² — TODO(tune)
    braking: 360, // px/s² — TODO(tune)
    steerRate: 190, // deg/s — TODO(tune)
    width: 28, // px
    length: 50, // px
    health: 50, // TODO(tune)
    footpathAllowed: false,
  },
  bus: {
    id: 'bus',
    name: 'Bus',
    maxSpeed: 300, // px/s — TODO(tune)
    reverseMax: 120, // px/s — 40% of maxSpeed
    acceleration: 140, // px/s² — TODO(tune)
    braking: 380, // px/s² — TODO(tune)
    steerRate: 90, // deg/s — TODO(tune)
    width: 60, // px
    length: 150, // px
    health: 160, // TODO(tune)
    footpathAllowed: false,
  },
} as const;

// Feedback: playing a long stretch without losing health slowly repairs the
// vehicle, up to its starting health. Only while actually driving, so idling
// (e.g. in a jam) can't be farmed. TODO(tune): not in the spec.
export const HEALTH_REGEN = {
  crashFreeSeconds: 12, // no health lost for this long before repair starts
  fractionPerSecond: 0.015, // of the vehicle's max health, per second
  minSpeed: 40, // px/s: must be moving at least this fast
} as const;

// §9 Unlocks: total stars (across all vehicles, best result only) required
// before a vehicle is selectable. Car and motorcycle are both free from the
// start; microbus/CNG/bus are "Later" per §2 and not modelled here.
export const UNLOCKS = {
  car: 0,
  motorcycle: 0,
  // Feedback: the Dhaka vehicles are selectable from the start rather than
  // star-gated (spec §2 calls them "Later" and defines no unlock cost).
  // TODO(tune): raise these if they should be earned.
  cng: 0,
  rickshaw: 0,
  bus: 0,
} as const;

// §4.3 Movement: steering weakens as speed rises. The spec describes this
// qualitatively but gives no falloff curve, so turnFactor(speed) is a linear
// ramp from 0 at a standstill (no turning while stationary, per §4.3) down to
// minTurnFactor at maxSpeed. TODO(tune): the curve shape and floor value.
export const STEERING = {
  minTurnFactor: 0.4,
} as const;

// §7.1 Road geometry, left to right. This is the straight-road prototype
// cross-section (Prototype 0.1, §15); per-segment width changes (e.g. the
// 3-to-2-lane merge) arrive with route/map data in M4.
export const ROAD = {
  footpathWidth: 60,
  laneWidth: 90,
  playerLanes: 3, // 270 px
  dividerWidth: 20,
  oppositeLanes: 2, // 180 px
  // Prototype straight-road length for greybox rendering; replaced by real
  // route segments (§7.2) in M4.
  length: 20000,
  // Feedback fix: the player starts this far inside the road's start edge, so
  // the car isn't half off the road with black void behind it. Also the
  // distance the road is drawn past each end of the route.
  startPadding: 200, // px — TODO(tune)
} as const;

// Feedback fix (movement feel). The spec's §4.3 only defines throttle/brake
// acceleration; without these the car never came to a true rest.
export const MOVEMENT = {
  coastDrag: 140, // px/s² deceleration when neither gas nor brake is held — TODO(tune)
  restSpeedEpsilon: 6, // px/s: with no gas held, |speed| below this snaps to exactly 0 — TODO(tune)
  reverseHoldSeconds: 0.4, // brake must be held this long at a standstill before reversing starts (§3.2 "hold when stopped") — TODO(tune)
} as const;

// §8 Collision and Damage; §8.1 Collision response — kerb and divider contact
// only. Vehicle/pedestrian collision classes (scrape/collision/high-speed)
// arrive with traffic and pedestrians in M3/M5/M6.
export const COLLISION = {
  kerbHealthLoss: 5,
  kerbSpeedMultiplier: 0.5, // car keeps 50% of its speed on kerb/divider contact
  kerbHealthSpeedThreshold: 0.3, // health only drops if speed was above 30% of top speed
  kerbCooldownSeconds: 0.5, // between health-affecting kerb/divider hits
} as const;

// §5.2 Traffic rules by type. Car width/length match VEHICLES.car exactly,
// per the spec's own table.
export const TRAFFIC = {
  car: {
    id: 'car',
    speedMin: 220, // px/s
    speedMax: 280, // px/s
    width: 36, // px
    length: 72, // px
  },
  bus: {
    id: 'bus',
    speedMin: 160, // px/s
    speedMax: 200, // px/s
    width: 60, // px
    length: 150, // px
  },
  rickshaw: {
    id: 'rickshaw',
    speedMin: 60, // px/s
    speedMax: 80, // px/s
    width: 28, // px
    length: 50, // px
  },
  cng: {
    id: 'cng',
    speedMin: 180, // px/s
    speedMax: 230, // px/s
    width: 32, // px
    length: 56, // px
  },
  motorcycle: {
    id: 'motorcycle',
    speedMin: 280, // px/s
    speedMax: 340, // px/s
    width: 22, // px — spec §5.2 says 14; matches the player motorcycle (feedback)
    length: 56, // px — spec §5.2 says 40
  },
  // §5.2: "Car or CNG size" — car size picked as the deterministic default.
  // TODO(tune): no rule is given for which map-placed parked vehicles use
  // which size; revisit once a real map wants to mix the two.
  parked: {
    id: 'parked',
    speedMin: 0, // px/s
    speedMax: 0, // px/s
    width: 36, // px
    length: 72, // px
  },
  // §5.5 Police car: car-sized, follows the shared rules only (never pursues).
  police: {
    id: 'police',
    speedMin: 200, // px/s
    speedMax: 250, // px/s
    width: 36, // px
    length: 72, // px
  },
  // §5.5 Roadblock piece: a static barrier; two of them leave the gap. Width
  // is set per piece at spawn, so only the length is fixed here.
  barrier: {
    id: 'barrier',
    speedMin: 0, // px/s
    speedMax: 0, // px/s
    width: 0, // px: set per piece at spawn
    length: 24, // px — TODO(tune): not given in §5.5
  },
} as const;

// §5.1 Shared traffic rules.
export const TRAFFIC_RULES = {
  keepDistanceLookAhead: 120, // px ahead of the front bumper
  keepDistanceGap: 30, // px gap to maintain once matched
  keepDistanceMaxDecel: 400, // px/s² max deceleration while closing the gap
  sidewaysMoveSpeed: 60, // px/s for any scripted sideways move
  sidewaysClearanceMargin: 30, // px required clear, front and back, for a sideways move
} as const;

// §5.2 Car-only sideways shift. §7.3's scripted-point map data doesn't exist
// until M4, so for M3's plain straight road each spawned car independently
// rolls (via the seeded RNG) one forward offset, side and magnitude at which
// it attempts its single shift — a placeholder for real scripted points.
// TODO(tune): replaced by per-segment scripted data in M4.
export const CAR_SIDEWAYS_SHIFT = {
  // Feedback fix: spec says 30-60 px, which parks cars on the lane line. One
  // full lane width lands them in the next lane's centre instead.
  minMagnitude: 90, // px — deviates from spec §5.2 (30), see docs/progress.md
  maxMagnitude: 90, // px — deviates from spec §5.2 (60)
  minTriggerDistance: 400, // px travelled before the shift is attempted
  maxTriggerDistance: 2000, // px
} as const;

// §5.3 Spawning and density. Per-segment spawn tables (§7.3) now drive type
// mix and target count; this holds only the parts that aren't per-segment.
export const SPAWN = {
  poolCapacity: 90, // fixed pool size; must exceed the busiest segment's target plus parked vehicles and cluster overshoot, with margin
  aheadOfPlayerDistance: 1600, // px: far edge of the spawn window ahead of the player
  offscreenSpawnDistance: 900, // px: steady-state spawns stay beyond ~896px visible (DISPLAY.height * 0.7), so nothing pops into view
  // Feedback: the road must have traffic behind you and must stay populated
  // when you stop. Traffic spawns behind (off-screen) and drives past; anything
  // that has gone far ahead or far behind is recycled. TODO(tune)
  behindStartMinDistance: 250, // px: at the start of a run some traffic is already visible behind you
  behindSpawnMinDistance: 520, // px: behind-spawns stay beyond the ~380px visible behind the player
  behindSpawnMaxDistance: 1100, // px
  behindPlayerDespawnDistance: 1300, // px: despawn once this far behind the player
  aheadDespawnDistance: 2000, // px: recycle vehicles that have driven this far ahead of the player
  behindRampFloor: 0.7, // the easy-start ramp never thins the traffic behind you below this
  behindStartMaxDistance: 650, // px: behind-you traffic at the start of a run sits close enough to be seen
  behindDensityFraction: 0.8, // behind-the-player target, as a fraction of the segment's target count
  // Feedback fix: easy start. Nothing is placed closer than this to the
  // player at the start of a run, and density ramps from `rampStartFraction`
  // of the segment target up to 100% over `rampDistance` px of route. TODO(tune)
  startClearDistance: 400, // px (was 600: too empty ahead when stopped)
  rampStartFraction: 0.3,
  rampDistance: 3000, // px of route progress
  // Feedback fix: never fill every lane within this y-window around a new
  // spawn, so a gap to drive through always exists. TODO(tune)
  passableWindow: 160, // px
} as const;

// §5.4: junctions and bus stops marked as jam zones cap traffic speed.
export const JAM = {
  speedCap: 110, // px/s. Spec §5.4 says 60; raised after playtest feedback (the player was pinned to a crawling queue). TODO(tune)
  // Feedback fix: while the player is stopped in a jam zone with a vehicle
  // right ahead, the run timer is frozen (can't be penalised for a jam).
  freezeTimerWhenBlocked: true,
  blockedSpeed: 8, // px/s: player counts as stopped below this
  blockedLookAhead: 90, // px: a vehicle within this gap ahead counts as blocking
} as const;

// §5.2: buses stop for a rolled duration at each bus-stop zone.
export const BUS_STOP = {
  minDwellSeconds: 3,
  maxDwellSeconds: 6,
} as const;

// §5.2: rickshaw continuous sideways drift, a sine wave around a fixed base x.
export const RICKSHAW_DRIFT = {
  amplitude: 12, // px
  period: 3, // seconds per full wave
} as const;

// §5.2: motorcycle continuous weave. TODO(tune): the spec says "weaves along
// preset offsets" but gives no amplitude or period; modelled as the same
// kind of sine drift as the rickshaw, with a smaller, faster wave.
export const MOTORCYCLE_WEAVE = {
  amplitude: 25, // px
  period: 2.5, // seconds per full wave
} as const;

// §5.2: inside a map wrongWay zone, motorcycles travel against traffic,
// toward the player, at this fixed speed (not their own speedMin–speedMax).
export const MOTORCYCLE_WRONG_WAY = {
  speed: 200, // px/s
} as const;

// §5.2: CNG scripted-point cut-in. §7.3's segment data has no scripted-point
// feature type, so — same placeholder approach as CAR_SIDEWAYS_SHIFT — each
// spawned CNG independently rolls a forward-travel trigger distance via the
// seeded RNG. At trigger, unlike the car's pre-rolled magnitude/side, it
// searches `offsets` (nearest first) for the first side clear to cut into.
// TODO(tune): replaced by real per-segment scripted points once that map
// data format exists.
export const CNG_CUTIN = {
  minTriggerDistance: 400, // px
  maxTriggerDistance: 2000, // px
  offsets: [-90, 90] as readonly number[], // px, nearest-first; one lane width so cut-ins land in a lane centre (spec §5.2 says 30-60)
} as const;

// §5.2: rickshaws spawn in clusters rather than individually.
export const RICKSHAW_CLUSTER = {
  minSize: 2,
  maxSize: 4,
  spacing: 40, // px gap beyond each rickshaw's own length between cluster members
} as const;

// §7.3 map-placed parked vehicles: clearance from the kerb/divider line, and
// spacing between consecutive vehicles within the same `parked` feature.
// §6 "waiting passengers" at bus stops are placed the same way, but the spec
// gives no count or exact placement rule beyond "outer edge of the road" —
// the three waitingPassenger* values are TODO(tune).
export const MAP_PLACEMENT = {
  parkedMargin: 10, // px
  parkedSpacing: 10, // px
  waitingPassengerCount: 2, // per bus stop
  waitingPassengerMargin: 14, // px inside the kerb line (PEDESTRIAN.radius + a little clearance)
  waitingPassengerSpacing: 24, // px between consecutive waiting passengers
} as const;

// §8 / §8.1 Vehicle-vs-vehicle collision (player vs traffic only — traffic
// has no health field in the spec, and the keep-distance rule is relied on
// to prevent traffic-vs-traffic overlap).
export const VEHICLE_COLLISION = {
  scrapeSpeedThreshold: 80, // px/s relative speed, below = scrape
  highSpeedThreshold: 250, // px/s relative speed, above = high-speed collision
  scrapeHealthLoss: 5,
  collisionHealthLoss: 15,
  highSpeedHealthLoss: 30,
  scrapeSpeedMultiplier: 0.7, // player keeps 70% of speed on a scrape
  collisionSpeedMultiplier: 0.3, // player keeps 30% of speed on collision/high-speed
  hitVehiclePauseSeconds: 1, // the traffic vehicle that was hit stops for this long
  invulnerabilitySeconds: 1, // player takes no further damage/points during this window
  // Feedback fix: continuous contact with the same traffic vehicle (stuck
  // against a bus) is ONE hit. A new hit on that vehicle needs this long
  // without contact first. TODO(tune)
  rehitCooldownSeconds: 0.6,
  lowHealthThreshold: 0.5, // below 50% health...
  lowHealthSpeedMultiplier: 0.8, // ...top speed drops by 20%
} as const;

// §8 Near miss.
export const NEAR_MISS = {
  distance: 12, // px gap counted as a near miss
  speedThreshold: 0.6, // player speed must exceed 60% of its own maxSpeed
  cap: 40, // per run
} as const;

// §6 Pedestrians.
export const PEDESTRIAN = {
  radius: 9, // px
  speedMin: 55, // px/s
  speedMax: 75, // px/s
  spawnIntervalMin: 4, // seconds, per crossing zone
  spawnIntervalMax: 8, // seconds
  maxPerZone: 3, // on the road at once, per crossing zone (overbridge users don't count)
  minWarningSeconds: 1.5, // §6: "at least 1.5 seconds" on the footpath before stepping out
  maxWarningSeconds: 3, // TODO(tune): the spec gives only a minimum
  midwayStopChance: 0.25,
  midwayStopDurationSeconds: 1,
  pairChance: 0.2,
  overbridgeChance: 0.5, // only rolled when the crossing has overbridge: true
  pairYOffset: 10, // px: along-road separation between paired walkers so they don't fully overlap — TODO(tune)
  poolCapacity: 40, // TODO(tune): must exceed (maxPerZone x 2 for pairs) per crossing zone, plus overbridge users and waiting passengers, with margin
} as const;

// §3.3 Horn: affects anything inside a zone ahead of the player, with a
// cooldown so it can't be held down to clear the road.
export const HORN = {
  aheadDistance: 200, // px: zone extends this far ahead of the player
  width: 120, // px: zone width, centered on the player's x
  cooldownSeconds: 2,
  rickshawShiftMagnitude: 20, // px, toward the nearer kerb
  rickshawShiftDurationSeconds: 0.5,
  pedestrianWaitExtensionSeconds: 1, // added to waitTimer for a pedestrian still on the footpath
  pedestrianSpeedBoostMultiplier: 1.5,
  pedestrianSpeedBoostSeconds: 1,
} as const;

// §3.1 Goal and end conditions. The finish zone is the last `FINISH.length`
// px of the route (the route's last segment ends at y=0, per rule 7), and
// counts as reached only below `FINISH.maxSpeed`.
export const RUN = {
  timeLimitSeconds: 180,
  finish: {
    length: 300, // px
    maxSpeed: 20, // px/s
  },
  // The road has an end wall at the finish line (feedback: players drove past
  // the end into empty space). Arriving faster than finish.maxSpeed is a
  // crash that costs this much health, then the car stops and the run ends.
  // Not in the spec. TODO(tune)
  endWallHealthLoss: 15,
} as const;

// §9 Scoring. Only the events the spec's table lists are scored; kerb/divider
// contact and pedestrian-hit (instant fail, not a points event) are not in
// that table and score 0. §9's table has only two collision tiers ("Scrape"
// and "Collision (any)") against §8.1's three collision classes
// (scrape/collision/highSpeed) — "any" is read literally, so both 'collision'
// and 'highSpeed' score the same -150.
export const SCORING = {
  finishPoints: 1000,
  pointsPerSecondLeft: 10,
  nearMissPoints: 25,
  scrapePoints: -50,
  collisionPoints: -150, // covers both 'collision' and 'highSpeed' classes
  finePoints: -100,
  twoStarThreshold: 1800,
  threeStarThreshold: 2600,
} as const;

// §9 Streak combo: consecutive near misses scale near-miss points. All values
// are starting points for playtesting. TODO(tune)
export const COMBO = {
  windowSeconds: 4, // max gap between near misses before the streak lapses
  multiplierStep: 0.25, // added to the multiplier for each near miss after the first
  maxMultiplier: 2, // cap; keeps 40 near misses at <= 2,000 points (§12.7 5,000 score cap)
} as const;

// §3.6 Heat and §5.5 police/roadblocks. All values are starting points for
// playtesting. TODO(tune)
export const HEAT = {
  maxValue: 100,
  // §3.6 levels: heat value at which each level begins (index = level).
  levelThresholds: [0, 15, 35, 55, 75, 90] as readonly number[],
  maxLevel: 5,
  // §3.6 sources.
  sources: {
    fineInPoliceZone: 25,
    outsideZonePerSecond: 6, // footpath / wrong side outside a police zone
    scrape: 5,
    collision: 15,
    highSpeedCollision: 30,
    hornDuringCooldown: 2, // per press
  },
  // §3.6 decay: starts this long after the last heat was added.
  decayGraceSeconds: 3,
  decayPerSecond: 4,
  // §3.6 fines: multiplier by level, rate limit, and the level from which
  // fines also apply outside police zones.
  fineMultipliers: [1, 1.25, 1.5, 1.75, 2, 2.5] as readonly number[],
  fineRoundTo: 5,
  fineMinGapSeconds: 2,
  outsideZoneFineLevel: 2,
  // §3.6 time penalty on a rise into one of these levels.
  timePenaltyMinLevel: 3,
  timePenaltySeconds: 3,
  timePenaltyCooldownSeconds: 10,
  // §9 heat penalty: points per level of peak heat, applied once at the finish.
  penaltyPerPeakLevel: 50,
  // §5.5 extra police cars by level (index = level).
  policeCount: [0, 1, 2, 3, 4, 6] as readonly number[],
  // §5.5 roadblocks.
  roadblock: {
    minLevel: 4,
    gapWidth: 80, // px
    gapMargin: 10, // px: the gap keeps at least this much barrier on each side
    spacingSeconds: 25, // between roadblock spawns
    leadDistance: 900, // px ahead of the player
    finishExclusion: 1500, // px: none within this distance of the finish zone
    clearMargin: 30, // px: no traffic within this of the barrier when it spawns
    mergeClearance: 200, // px: no lane-count change within this of the barrier
  },
} as const;

// §12.7 Online leaderboard: every Supabase call races against this timeout
// (CLAUDE.md rule 12: gameplay never waits on the network).
export const ONLINE = {
  timeoutMs: 8000,
} as const;
