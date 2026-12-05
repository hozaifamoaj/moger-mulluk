import Phaser from 'phaser';
import { DISPLAY, DISPLAY_UNITS, ROAD, RUN, SIM, VEHICLES, VEHICLE_COLLISION, HORN, HEAT } from '../sim/config';
import { computeRoadEdges } from '../sim/road';
import { Sim } from '../sim/sim';
import { comboMultiplier } from '../sim/combo';
import { dailySeed, dhakaDayNumber } from '../daily';
import { Coach, hintStringKey, loadSeenHints, saveSeenHints } from '../ui/coach';
import { getChapter, pick, type Chapter, type ChapterId } from '../story/chapters';
import { GhostRecorder, ghostPoseAt, loadGhost, type GhostPose, type GhostTrack } from '../ghost';
import { RouteMap, validateSegments } from '../sim/map';
import { KeyboardInput } from '../ui/KeyboardInput';
import { TouchInput } from '../ui/TouchInput';
import { getSettings, type Language } from '../settings';
import { FONT_FAMILY, t } from '../ui/strings';
import { PEDESTRIAN_TEXTURE, PLAYER_TEXTURE, TRAFFIC_TEXTURE } from '../ui/sprites';
import { roadCurveX, roadHeading } from '../ui/roadCurve';
import { AudioDirector } from '../ui/audioDirector';
import { getAllBests } from '../vehicles';
import { updateSidePanels } from '../ui/sidePanels';
import type { FailReason, PlayableVehicleId, SimEvent, VehicleConfig } from '../sim/types';

const MAP_URL = 'assets/maps/mohakhali-banani.json';

// §3.5: a brief non-interactive delay before the sim starts stepping — the
// timer (which only advances inside Sim.step) correctly doesn't count it.
const COUNTDOWN_SECONDS = 3;
const CHAPTER_COUNTDOWN_SECONDS = 5; // story runs: time to read the intro card (the sim clock is not running)
// How long "GO!" stays on screen once the sim has started (the timer starts
// at GO, not before).
const GO_FLASH_SECONDS = 0.8;

// Road/HUD colors. Vehicle and pedestrian visuals are sprites from
// src/ui/sprites.ts (rule 13) — sizes and positions come from
// src/sim/config.ts, not from here.
const COLORS = {
  footpath: 0x3a3f33,
  carriageway: 0x24262b,
  divider: 0x7a6a2a,
  laneMarking: 0xdddddd,
  healthBarBg: 0x222222,
  healthBarFill: 0x55cc55,
  healthBarFillLow: 0xcc5555,
  nearMissText: '#ffee66',
  fineText: '#ff6666',
  pedestrianHitText: '#ff3333',
  hornText: '#66ccff',
  overbridgeBand: 0x3a3a3a,
  hornBarBg: 0x222222,
  hornBarReady: 0x66ccff,
  hornBarCharging: 0x555555,
} as const;
const OPPOSITE_SHADE_ALPHA = 0.5;
const LANE_MARKING = { dash: 40, gap: 40, width: 3 } as const;
const CAMERA_PLAYER_SCREEN_FRACTION = 0.7; // §build-plan M2: car sits at ~70% of screen height
// §10.1 HUD layout, on a solid top bar so it never overlaps traffic: score and
// speed (left), timer (center), pause (right), best score (right, second row),
// labelled health and horn bars (bottom row of the bar), route progress (top edge).
const PROGRESS_BAR = { height: 6 } as const;
const HUD_BAR = { height: 116, color: 0x0d0f12, border: 0x3a3f46 } as const;
const HEALTH_BAR = { x: 12, y: 82, width: 220, height: 24 } as const;
const HORN_BAR = { x: 250, y: 82, width: 160, height: 24 } as const;
const HUD_FONT_BOLD = { fontFamily: FONT_FAMILY, fontStyle: 'bold' } as const;
const LOW_TIME_SECONDS = 30; // timer turns red below this
// Decorative far-carriageway traffic: the same vehicle sprites as the player's
// side, driving the other way. Pure presentation (no collision, not part of the
// sim, can't be reached across the barrier). One speed per lane keeps the
// spacing between them constant.
const AMBIENT = {
  perLane: 6,
  laneSpeeds: [250, 310],
  types: ['car', 'bus', 'cng', 'car', 'rickshaw', 'car', 'motorcycle'] as const,
  spacing: 330, // px between oncoming vehicles in one lane
  despawnBelow: 260,
  alpha: 0.95,
} as const;
const ROAD_CHUNK = 960; // px of route per road Graphics, so far-away stretches can be hidden
const ROAD_SLICE = 24; // px: each road band is drawn as quads this long, following the curve
const FINISH_BARRIER = { thickness: 40, stripe: 40, lineHeight: 36 } as const;
const BLINK_INTERVAL_MS = 100; // §8.1: player sprite blinks while invulnerable
const HEAT_FLASH_MS = 1000; // §10.1: heat stars flash this long after the level rises
const GHOST_ALPHA = 0.35; // best-run ghost: see-through so it never hides traffic
const GHOST_TINT = 0x66ccff;
const GHOST_LINGER_SECONDS = 2; // ghost stays at its finish this long, then hides
// §6: overbridge is a cosmetic-only structure (never collidable, §6/§8) drawn
// as a translucent band spanning the full road width at the crossing's y.
const OVERBRIDGE_VISUAL = { thickness: 24, alpha: 0.5, depth: 50 } as const;
// M9 / §11 audio: presentation-only cosmetic thresholds (not sim rules, so
// kept here rather than src/sim/config.ts, matching COLORS/HEALTH_BAR above).
const AUDIO = {
  brakeMinSpeed: 15, // px/s: below this, pressing brake is a stop, not a squeal
  bellRangePx: 140, // px from the player a rickshaw must be within to ring
  bellCooldownMinMs: 4000,
  bellCooldownMaxMs: 8000,
} as const;

export interface GameSceneData {
  vehicleId?: PlayableVehicleId;
  // Daily challenge: seed comes from today's Dhaka date instead of the clock.
  daily?: boolean;
  // Story chapter: intro card during the countdown, outcome lines on Results.
  chapter?: ChapterId;
}

export class GameScene extends Phaser.Scene {
  private sim!: Sim;
  private map!: RouteMap;
  private vehicleId!: PlayableVehicleId;
  private dailyDay: number | null = null;
  private chapter: Chapter | null = null;
  private ringBroken = false;
  private storyCard: Phaser.GameObjects.Container | null = null;
  private ringText!: Phaser.GameObjects.Text;
  private coach!: Coach;
  private hintText!: Phaser.GameObjects.Text;
  private ghostRecorder = new GhostRecorder();
  private ghostTrack: GhostTrack | null = null;
  private ghostSprite: Phaser.GameObjects.Sprite | null = null;
  private readonly ghostPose: GhostPose = { x: 0, y: 0, heading: 0, ended: false };
  private vehicleConfig!: VehicleConfig;
  private language!: Language;
  private keyboardInput!: KeyboardInput;
  private touchInput: TouchInput | null = null;
  private car!: Phaser.GameObjects.Sprite;
  private trafficSprites!: Phaser.GameObjects.Sprite[];
  private pedestrianSprites!: Phaser.GameObjects.Sprite[];
  private rickshawBellCooldownMs!: number[];
  private audio!: AudioDirector;
  private wasBraking = false;
  private healthBarFill!: Phaser.GameObjects.Rectangle;
  private healthLabel!: Phaser.GameObjects.Text;
  private hornLabel!: Phaser.GameObjects.Text;
  private bestText!: Phaser.GameObjects.Text;
  private jamText!: Phaser.GameObjects.Text;
  private bestScore: number | null = null;
  private ambient: { sprite: Phaser.GameObjects.Sprite; speed: number; lane: number; laneX: number; y: number }[] = [];
  private roadChunks: { graphics: Phaser.GameObjects.Graphics; topY: number; bottomY: number }[] = [];
  private hornBarFill!: Phaser.GameObjects.Rectangle;
  private debugText!: Phaser.GameObjects.Text;
  private debugVisible = false;
  private accumulatorMs = 0;
  private isPaused = false;
  private countdownRemaining = COUNTDOWN_SECONDS;
  private goFlashRemaining = 0;
  private countdownText!: Phaser.GameObjects.Text;
  private scoreSpeedText!: Phaser.GameObjects.Text;
  private timerText!: Phaser.GameObjects.Text;
  // §10.1: heat stars under the timer; flashes for HEAT_FLASH_MS after a rise.
  private heatText!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private heatFlashUntilMs = 0;
  private progressBarFill!: Phaser.GameObjects.Rectangle;
  private ended = false;

  constructor() {
    super('Game');
  }

  preload(): void {
    this.load.json('map', MAP_URL);
  }

  create(data: GameSceneData): void {
    // Phaser scene instances persist across restarts (scene.start('Game') on
    // an already-created scene reuses the instance), so fields with
    // non-falsy defaults must be reset explicitly here.
    this.isPaused = false;
    this.ended = false;
    this.chapter = data?.chapter ? getChapter(data.chapter) : null;
    this.ringBroken = false;
    this.storyCard = null;
    this.countdownRemaining = this.chapter ? CHAPTER_COUNTDOWN_SECONDS : COUNTDOWN_SECONDS;
    this.goFlashRemaining = GO_FLASH_SECONDS;
    this.accumulatorMs = 0;
    this.wasBraking = false;
    this.vehicleId = data?.vehicleId ?? 'car';
    this.vehicleConfig = VEHICLES[this.vehicleId];
    this.language = getSettings().language;

    const language = this.language;

    this.map = this.loadMap();

    const seedParam = new URLSearchParams(window.location.search).get('seed');
    this.dailyDay = data?.daily ? dhakaDayNumber(Date.now()) : null;
    const seed =
      this.dailyDay !== null
        ? dailySeed(this.dailyDay)
        : seedParam !== null && seedParam !== ''
          ? Number(seedParam)
          : Date.now();
    this.sim = new Sim(seed, this.map, undefined, this.vehicleId);
    this.keyboardInput = new KeyboardInput(this);
    // Touch controls on any touch-capable or coarse-pointer device (phones, tablets).
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    this.touchInput = this.sys.game.device.input.touch || coarse ? new TouchInput(this) : null;

    this.roadChunks = [];
    this.drawRoad();
    this.drawOverbridges();

    this.trafficSprites = this.sim.state.traffic.map(() =>
      this.add.sprite(0, 0, TRAFFIC_TEXTURE.car).setOrigin(0.5).setVisible(false),
    );
    this.rickshawBellCooldownMs = this.sim.state.traffic.map(() => this.randomBellCooldown());

    this.pedestrianSprites = this.sim.state.pedestrians.map(() =>
      this.add.sprite(0, 0, PEDESTRIAN_TEXTURE.waiting).setOrigin(0.5).setVisible(false),
    );

    this.car = this.add
      .sprite(this.sim.state.player.x, this.sim.state.player.y, PLAYER_TEXTURE[this.vehicleId])
      .setOrigin(0.5);

    // Ghost of the best run for this vehicle (or today's best daily run).
    this.ghostRecorder = new GhostRecorder();
    this.ghostRecorder.record(0, this.sim.state.player);
    this.ghostTrack = getSettings().ghost ? loadGhost(this.vehicleId, this.dailyDay) : null;
    this.ghostSprite = null;
    if (this.ghostTrack) {
      this.ghostSprite = this.add
        .sprite(0, 0, PLAYER_TEXTURE[this.vehicleId])
        .setOrigin(0.5)
        .setAlpha(GHOST_ALPHA)
        .setTint(GHOST_TINT)
        .setDepth(5);
    }

    this.createAmbientTraffic();
    updateSidePanels(language);

    // M9 / §11: procedurally synthesised audio (src/ui/audioDirector.ts).
    // GameScene's instance persists across restarts, so the continuous
    // engine/ambience nodes are torn down on shutdown and restarted fresh
    // each create(); 'pause'/'resume' cover both the Pause menu and the
    // tab-hidden case (main.ts calls scene.pause()/resume() for both).
    this.audio = new AudioDirector(getSettings().sound);
    this.audio.resume();
    this.audio.start();
    this.events.on('pause', () => this.audio.suspend());
    this.events.on('resume', () => this.audio.resume());
    this.events.once('shutdown', () => this.audio.teardown());

    this.bestScore = getAllBests()[this.vehicleId]?.score ?? null;

    this.add
      .rectangle(0, 0, DISPLAY.width, HUD_BAR.height, HUD_BAR.color, 1)
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setDepth(999);
    this.add
      .rectangle(0, HUD_BAR.height, DISPLAY.width, 2, HUD_BAR.border, 1)
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setDepth(999);

    const bar = (x: number, y: number, width: number, height: number, fill: number): Phaser.GameObjects.Rectangle => {
      this.add
        .rectangle(x, y, width, height, COLORS.healthBarBg)
        .setOrigin(0, 0)
        .setScrollFactor(0)
        .setDepth(1000)
        .setStrokeStyle(2, 0x555b63);
      return this.add.rectangle(x, y, width, height, fill).setOrigin(0, 0).setScrollFactor(0).setDepth(1001);
    };
    const barLabel = (bx: number, by: number, bw: number, bh: number): Phaser.GameObjects.Text =>
      this.add
        .text(bx + bw / 2, by + bh / 2, '', {
          ...HUD_FONT_BOLD,
          fontSize: '16px',
          color: '#ffffff',
          stroke: '#000000',
          strokeThickness: 3,
        })
        .setOrigin(0.5)
        .setScrollFactor(0)
        .setDepth(1002);

    this.healthBarFill = bar(HEALTH_BAR.x, HEALTH_BAR.y, HEALTH_BAR.width, HEALTH_BAR.height, COLORS.healthBarFill);
    this.healthLabel = barLabel(HEALTH_BAR.x, HEALTH_BAR.y, HEALTH_BAR.width, HEALTH_BAR.height);
    this.hornBarFill = bar(HORN_BAR.x, HORN_BAR.y, HORN_BAR.width, HORN_BAR.height, COLORS.hornBarReady);
    this.hornLabel = barLabel(HORN_BAR.x, HORN_BAR.y, HORN_BAR.width, HORN_BAR.height);

    this.add
      .rectangle(0, 0, DISPLAY.width, PROGRESS_BAR.height, COLORS.healthBarBg)
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setDepth(1000);
    this.progressBarFill = this.add
      .rectangle(0, 0, 0, PROGRESS_BAR.height, COLORS.hornBarReady)
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setDepth(1001);

    this.scoreSpeedText = this.add
      .text(12, 14, '', { ...HUD_FONT_BOLD, fontSize: '24px', color: '#ffffff', lineSpacing: 6 })
      .setScrollFactor(0)
      .setDepth(1000);

    this.timerText = this.add
      .text(DISPLAY.width / 2, 8, '', { ...HUD_FONT_BOLD, fontSize: '44px', color: '#ffffff' })
      .setOrigin(0.5, 0)
      .setScrollFactor(0)
      .setDepth(1000);

    this.heatText = this.add
      .text(DISPLAY.width / 2, 56, '', { ...HUD_FONT_BOLD, fontSize: '26px', color: '#ff6b6b' })
      .setOrigin(0.5, 0)
      .setScrollFactor(0)
      .setDepth(1000);

    this.comboText = this.add
      .text(DISPLAY.width / 2, 92, '', { ...HUD_FONT_BOLD, fontSize: '24px', color: '#ffee66' })
      .setOrigin(0.5, 0)
      .setScrollFactor(0)
      .setDepth(1000);

    this.ringText = this.add
      .text(DISPLAY.width / 2, 122, '', { ...HUD_FONT_BOLD, fontSize: '22px', color: '#ffee66' })
      .setOrigin(0.5, 0)
      .setScrollFactor(0)
      .setDepth(1000);

    this.bestText = this.add
      .text(DISPLAY.width - 12, 56, '', { ...HUD_FONT_BOLD, fontSize: '20px', color: '#ffee66' })
      .setOrigin(1, 0)
      .setScrollFactor(0)
      .setDepth(1000);

    const pauseButton = this.add
      .text(DISPLAY.width - 12, 14, t('pause', language), {
        fontSize: '22px',
        color: '#ffffff',
        backgroundColor: '#2f343b',
        padding: { x: 12, y: 6 },
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(1, 0)
      .setScrollFactor(0)
      .setDepth(1000)
      .setInteractive({ useHandCursor: true });
    pauseButton.on('pointerup', () => this.pauseGame());

    this.jamText = this.add
      .text(DISPLAY.width / 2, HUD_BAR.height + 12, t('jamPaused', language), {
        ...HUD_FONT_BOLD,
        fontSize: '22px',
        color: '#ffcc00',
        backgroundColor: '#000000c0',
        padding: { x: 12, y: 6 },
      })
      .setOrigin(0.5, 0)
      .setScrollFactor(0)
      .setDepth(1000)
      .setVisible(false);

    this.countdownText = this.add
      .text(DISPLAY.width / 2, DISPLAY.height / 2, '', { fontSize: '96px', color: '#ffffff' })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(2000);

    if (this.chapter) this.storyCard = this.createStoryCard(this.chapter);

    // First-run hints: one at a time, each shown once (see src/ui/coach.ts).
    this.coach = new Coach(loadSeenHints(), getSettings().hints, saveSeenHints);
    this.hintText = this.add
      .text(DISPLAY.width / 2, 330, '', {
        fontSize: '22px',
        color: '#ffee66',
        backgroundColor: '#111317',
        padding: { x: 16, y: 10 },
        align: 'center',
        wordWrap: { width: DISPLAY.width - 120 },
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(1500)
      .setAlpha(0.92)
      .setVisible(false);

    this.input.keyboard?.addKey('ESC').on('down', () => this.pauseGame());
    this.input.keyboard?.addKey('P').on('down', () => this.pauseGame());

    this.debugText = this.add
      .text(8, HUD_BAR.height + 50, '', { fontSize: '16px', color: '#ffffff', backgroundColor: '#000000a0', padding: { x: 6, y: 4 } })
      .setScrollFactor(0)
      .setDepth(1000)
      .setVisible(this.debugVisible);

    // §3.2 Controls: on-screen reminder of the keyboard bindings, shown only
    // on non-touch devices (touch players see the on-screen buttons directly).
    if (!this.touchInput) {
      this.add
        .text(DISPLAY.width / 2, DISPLAY.height - 8, t('controlsHint', language), {
          fontSize: '15px',
          color: '#ffffffcc',
          backgroundColor: '#000000a0',
          padding: { x: 8, y: 4 },
          fontFamily: FONT_FAMILY,
        })
        .setOrigin(0.5, 1)
        .setScrollFactor(0)
        .setDepth(1000);
    }

    this.input.keyboard?.addKey('F1').on('down', () => {
      this.debugVisible = !this.debugVisible;
      this.debugText.setVisible(this.debugVisible);
    });

    this.applyCamera();
  }

  update(_time: number, deltaMs: number): void {
    if (this.countdownRemaining > 0) {
      this.countdownRemaining -= Math.min(deltaMs, SIM.maxFrameDeltaMs) / 1000;
      this.countdownText.setText(this.countdownRemaining > 0 ? Math.ceil(this.countdownRemaining).toString() : '');
      this.render();
      // The first frame that crosses zero must not step the sim with the
      // leftover frame time: the clock starts exactly at GO.
      return;
    }

    if (this.storyCard) {
      this.storyCard.destroy();
      this.storyCard = null;
    }

    // "GO!" overlays the first moments of the run; the sim is already live.
    if (this.goFlashRemaining > 0) {
      this.goFlashRemaining -= deltaMs / 1000;
      this.countdownText.setText(this.goFlashRemaining > 0 ? t('go', this.language) : '');
    }

    this.accumulatorMs += Math.min(deltaMs, SIM.maxFrameDeltaMs);
    const stepMs = SIM.stepSeconds * 1000;

    const events: SimEvent[] = [];
    while (this.accumulatorMs >= stepMs) {
      events.push(...this.sim.step(SIM.stepSeconds, this.readInput()));
      this.ghostRecorder.record(this.sim.state.stepCount, this.sim.state.player);
      this.accumulatorMs -= stepMs;
    }

    this.handleBrakeAudio();
    this.handleEvents(events);
    this.updateHint();
    this.render();
  }

  // §3.2: keyboard and touch are both always-live `Input` readers; whichever
  // one the player is using has its buttons/keys down, the other reads all
  // zero/false, so a straightforward OR merge needs no "active device" state.
  private readInput() {
    const keyboard = this.keyboardInput.read();
    if (!this.touchInput) return keyboard;

    const touch = this.touchInput.read();
    return {
      throttle: (keyboard.throttle || touch.throttle) as 0 | 1,
      brake: (keyboard.brake || touch.brake) as 0 | 1,
      steer: (keyboard.steer !== 0 ? keyboard.steer : touch.steer) as -1 | 0 | 1,
      horn: keyboard.horn || touch.horn,
    };
  }

  private handleEvents(events: SimEvent[]): void {
    for (const event of events) {
      if (event.type === 'nearMiss') this.showFloatingText(t('nearMiss', this.language), COLORS.nearMissText);
      if (event.type === 'fine') this.showFloatingText(t('fine', this.language), COLORS.fineText);
      if (event.type === 'comboBroken' && (event.comboCount ?? 0) >= 2) {
        this.showFloatingText(t('comboBroken', this.language), COLORS.fineText);
      }
      if (event.type === 'pedestrianHit') this.showFloatingText(t('pedestrianHit', this.language), COLORS.pedestrianHitText);
      if (event.type === 'hornUsed') {
        this.showFloatingText(t('honk', this.language), COLORS.hornText);
        this.audio.playHorn(this.vehicleId);
      }
      if (event.type === 'heatChanged' && (event.heatLevel ?? 0) > (event.previousHeatLevel ?? 0)) {
        this.heatFlashUntilMs = this.time.now + HEAT_FLASH_MS;
        this.showFloatingText(t('heatUp', this.language), COLORS.fineText);
        this.audio.playSiren();
      }
      if (event.type === 'timePenalty') this.showFloatingText(t('timePenalty', this.language), COLORS.pedestrianHitText);
      if (event.type === 'roadblockSpawned') {
        this.showFloatingText(t('roadblockAhead', this.language), COLORS.pedestrianHitText);
        this.audio.playRoadblockWarning();
      }
      if (
        event.type === 'vehicleCollision' &&
        this.chapter?.ring &&
        !this.ringBroken &&
        (event.collisionClass === 'collision' || event.collisionClass === 'highSpeed')
      ) {
        this.ringBroken = true;
        this.showFloatingText(t('ringDropped', this.language), COLORS.pedestrianHitText);
      }
      if (event.type === 'vehicleCollision') this.audio.playCrash(event.collisionClass === 'scrape' ? 'light' : 'heavy');
      if (event.type === 'finish') this.endRun('win');
      if (event.type === 'fail') this.endRun('fail', event.failReason);
    }
  }

  // M9 / §11: a one-shot brake squeal on the rising edge of the brake input,
  // not every frame it's held — read once here, separately from the sim
  // steps' own input reads, since this is a cosmetic trigger, not a sim rule.
  private handleBrakeAudio(): void {
    const braking = this.readInput().brake === 1;
    if (braking && !this.wasBraking && Math.abs(this.sim.state.player.speed) > AUDIO.brakeMinSpeed) {
      this.audio.playBrake();
    }
    this.wasBraking = braking;
  }

  private randomBellCooldown(): number {
    return AUDIO.bellCooldownMinMs + Math.random() * (AUDIO.bellCooldownMaxMs - AUDIO.bellCooldownMinMs);
  }

  // §3.5: hands off to the Results screen with everything it needs to
  // render the outcome; the sim itself has already frozen (runStatus !==
  // 'playing' makes further step() calls no-ops).
  private endRun(outcome: 'win' | 'fail', failReason?: FailReason): void {
    if (this.ended) return;
    this.ended = true;

    const { score, elapsedSeconds, nearMissCount, collisionCount, fineCount, stars, heat, heatPenalty, combo } = this.sim.state;
    this.scene.start('Results', {
      outcome,
      failReason: failReason ?? null,
      score,
      durationSeconds: elapsedSeconds,
      nearMissCount,
      collisionCount,
      fineCount,
      peakHeat: heat.peakLevel,
      heatPenalty,
      bestStreak: combo.peak,
      stars,
      seed: this.sim.seed,
      vehicleId: this.vehicleId,
      dailyDay: this.dailyDay,
      chapterId: this.chapter?.id ?? null,
      ringBroken: this.ringBroken,
      ghost: outcome === 'win' ? this.ghostRecorder.toData() : undefined,
    });
  }

  // §3.5 Paused state: a launched overlay scene, not a sim-side flag — the
  // sim simply isn't stepped while paused, so elapsed time (and therefore
  // the timer) correctly doesn't advance.
  private pauseGame(): void {
    if (this.isPaused || this.countdownRemaining > 0 || this.ended) return;
    this.isPaused = true;
    this.scene.pause();
    this.scene.launch('Pause');
  }

  // Read by PauseScene's Restart button so the chosen vehicle survives a restart.
  get currentVehicleId(): PlayableVehicleId {
    return this.vehicleId;
  }

  // Read by PauseScene's Restart button so a daily run restarts as a daily run.
  get currentChapter(): ChapterId | null {
    return this.chapter?.id ?? null;
  }

  get currentDaily(): boolean {
    return this.dailyDay !== null;
  }

  // Used by main.ts when the tab is hidden or loses focus: opens the normal
  // Pause overlay (instead of silently freezing), so the player resumes on
  // purpose and nothing moves while they're away.
  requestPause(): void {
    this.pauseGame();
  }

  // Called by PauseScene's Resume button after it resumes this scene.
  resumeFromPause(): void {
    this.isPaused = false;
  }

  // §8 / §9: floating acknowledgement text for a near miss or fine, tweened up and out.
  private showFloatingText(message: string, color: string): void {
    const { player } = this.sim.state;
    const text = this.add
      .text(this.screenX(player.x, player.y), player.y - this.vehicleConfig.length, message, { fontSize: '18px', color, fontFamily: FONT_FAMILY })
      .setOrigin(0.5)
      .setDepth(900);

    this.tweens.add({
      targets: text,
      y: text.y - 40,
      alpha: 0,
      duration: 800,
      onComplete: () => text.destroy(),
    });
  }

  private updateHint(): void {
    const now = this.sim.state.stepCount * SIM.stepSeconds;
    const hint = this.ended ? null : this.coach.update(this.sim.state, this.map, this.vehicleConfig.health, now);
    if (hint === null) {
      this.hintText.setVisible(false);
      return;
    }
    this.hintText.setText(t(hintStringKey(hint, this.touchInput !== null), this.language)).setVisible(true);
  }

  // Ghost playback follows sim time (steps), so it pauses with the sim.
  private renderGhost(): void {
    if (!this.ghostTrack || !this.ghostSprite) return;
    const seconds = this.sim.state.stepCount * SIM.stepSeconds;
    const pose = ghostPoseAt(this.ghostTrack, seconds, this.ghostPose);
    const gone = pose.ended && seconds > this.ghostTrack.duration + GHOST_LINGER_SECONDS;
    this.ghostSprite.setVisible(!gone);
    this.ghostSprite.setPosition(this.screenX(pose.x, pose.y), pose.y);
    this.ghostSprite.setRotation(pose.heading + roadHeading(pose.y, this.map.totalLength));
  }

  // Story intro: shown over the road while the countdown runs.
  private createStoryCard(chapter: Chapter): Phaser.GameObjects.Container {
    const width = DISPLAY.width - 80;
    const lines = chapter.intro.map((line) => pick(line, this.language)).join('\n\n');
    const title = this.add
      .text(0, -150, pick(chapter.title, this.language), { fontSize: '40px', color: '#ffee66', fontFamily: FONT_FAMILY })
      .setOrigin(0.5);
    const body = this.add
      .text(0, -60, lines, {
        fontSize: '24px',
        color: '#ffffff',
        align: 'center',
        wordWrap: { width: width - 60 },
        lineSpacing: 6,
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5, 0);
    const panel = this.add.rectangle(0, 0, width, 420, 0x111317, 0.85).setStrokeStyle(2, 0xffee66);
    return this.add
      .container(DISPLAY.width / 2, DISPLAY.height * 0.36, [panel, title, body])
      .setScrollFactor(0)
      .setDepth(1900);
  }

  private render(): void {
    const { player } = this.sim.state;
    this.car.setPosition(this.screenX(player.x, player.y), player.y);
    this.car.setRotation(player.heading + roadHeading(player.y, this.map.totalLength));
    this.car.setAlpha(this.blinkAlpha());
    this.renderGhost();

    this.audio.setEngineIntensity(Math.abs(player.speed) / this.vehicleConfig.maxSpeed);
    this.renderTraffic();
    this.renderPedestrians();
    this.renderHealthBar();
    this.renderHornBar();
    this.renderHud();
    this.renderAmbient();
    this.applyCamera();

    if (this.debugVisible) {
      this.debugText.setText(
        [
          `speed: ${player.speed.toFixed(0)} px/s (${(Math.abs(player.speed) * DISPLAY_UNITS.kmhPerPxPerSecond).toFixed(0)} km/h)`,
          `fps: ${this.game.loop.actualFps.toFixed(0)}`,
          `seed: ${this.sim.seed}`,
          `step: ${this.sim.state.stepCount}`,
          `heat: ${this.sim.state.heat.value.toFixed(1)} (level ${this.sim.state.heat.level}, peak ${this.sim.state.heat.peakLevel})`,
        ].join('\n'),
      );
    }
  }

  // §8.1: player sprite blinks on/off every BLINK_INTERVAL_MS while invulnerable.
  private blinkAlpha(): number {
    if (this.sim.state.invulnerability <= 0) return 1;
    return Math.floor(this.time.now / BLINK_INTERVAL_MS) % 2 === 0 ? 1 : 0.3;
  }

  private renderTraffic(): void {
    const { player, traffic } = this.sim.state;
    const frameDeltaMs = this.game.loop.delta;
    for (let i = 0; i < traffic.length; i++) {
      const vehicle = traffic[i];
      const sprite = this.trafficSprites[i];
      sprite.setVisible(vehicle.active);
      if (!vehicle.active) continue;

      sprite.setPosition(this.screenX(vehicle.x, vehicle.y), vehicle.y);
      sprite.setRotation(roadHeading(vehicle.y, this.map.totalLength) + (vehicle.direction === -1 ? Math.PI : 0));
      sprite.setTexture(TRAFFIC_TEXTURE[vehicle.type]);
      // §5.5: roadblock pieces are stretched to each piece's exact size; every other type uses its texture size.
      if (vehicle.type === 'barrier') sprite.setDisplaySize(vehicle.width, vehicle.length);
      else sprite.setScale(1);

      // M9 / §11: an occasional rickshaw bell, cosmetic only — a presentation-
      // side per-slot cooldown, since the sim has no concept of "has rung".
      if (vehicle.type === 'rickshaw') {
        this.rickshawBellCooldownMs[i] -= frameDeltaMs;
        if (this.rickshawBellCooldownMs[i] <= 0 && Math.abs(vehicle.y - player.y) < AUDIO.bellRangePx) {
          this.audio.playBell();
          this.rickshawBellCooldownMs[i] = this.randomBellCooldown();
        }
      }
    }
  }

  // §6: waiting-passenger, footpath-waiting/walking, and overbridge
  // pedestrians each use a distinct sprite so their state reads at a glance;
  // overbridge users are also drawn above everything else (depth), since
  // they're physically elevated and never a collision target.
  private renderPedestrians(): void {
    const pedestrians = this.sim.state.pedestrians;
    for (let i = 0; i < pedestrians.length; i++) {
      const ped = pedestrians[i];
      const sprite = this.pedestrianSprites[i];
      sprite.setVisible(ped.active);
      if (!ped.active) continue;

      sprite.setPosition(this.screenX(ped.x, ped.y), ped.y);
      if (ped.usesOverbridge) {
        sprite.setTexture(PEDESTRIAN_TEXTURE.overbridge);
        sprite.setDepth(OVERBRIDGE_VISUAL.depth + 1);
      } else {
        sprite.setTexture(ped.phase === 'waiting' ? PEDESTRIAN_TEXTURE.waiting : PEDESTRIAN_TEXTURE.walking);
        sprite.setDepth(0);
      }
    }
  }

  // §3.3: fills as the horn recharges, so the player can see at a glance
  // whether honking again is available.
  private renderHornBar(): void {
    const fraction = 1 - this.sim.state.hornCooldown / HORN.cooldownSeconds;
    const ready = this.sim.state.hornCooldown <= 0;
    this.hornBarFill.setSize(HORN_BAR.width * Math.max(0, Math.min(1, fraction)), HORN_BAR.height);
    this.hornBarFill.setFillStyle(ready ? COLORS.hornBarReady : COLORS.hornBarCharging);
    this.hornLabel.setText(t('hornLabel', this.language));
  }

  // §10.1 HUD: score/speed (top-left), countdown timer (top-center), best
  // score, and route progress (top edge bar, fraction of distance travelled).
  private renderHud(): void {
    const { player, score } = this.sim.state;
    const kmh = Math.round(Math.abs(player.speed) * DISPLAY_UNITS.kmhPerPxPerSecond);
    this.scoreSpeedText.setText(
      `${t('scoreLabel', this.language)}: ${Math.round(score)}\n${t('speedLabel', this.language)}: ${kmh} ${t('kmh', this.language)}`,
    );
    this.bestText.setText(
      `${t('bestLabel', this.language)}: ${this.bestScore === null ? '—' : Math.round(this.bestScore)}`,
    );

    const secondsLeft = Math.max(0, RUN.timeLimitSeconds - this.sim.state.elapsedSeconds);
    this.timerText.setText(Math.ceil(secondsLeft).toString());
    this.timerText.setColor(secondsLeft <= LOW_TIME_SECONDS ? '#ff6666' : '#ffffff');
    this.jamText.setVisible(this.sim.state.timerFrozen);

    const heatLevel = this.sim.state.heat.level;
    this.heatText.setText('★'.repeat(heatLevel) + '☆'.repeat(HEAT.maxLevel - heatLevel));
    const flashing = this.time.now < this.heatFlashUntilMs;
    this.heatText.setAlpha(flashing && Math.floor(this.time.now / BLINK_INTERVAL_MS) % 2 === 0 ? 0.3 : heatLevel === 0 ? 0.5 : 1);

    if (this.chapter?.ring) {
      this.ringText.setText(
        `${t('ringLabel', this.language)}: ${this.ringBroken ? t('ringLost', this.language) : t('ringSafe', this.language)}`,
      );
      this.ringText.setColor(this.ringBroken ? '#ff6666' : '#ffee66');
    }

    const { count: comboCount } = this.sim.state.combo;
    this.comboText.setText(
      comboCount >= 2 ? `${t('comboLabel', this.language)} ×${comboMultiplier(comboCount).toFixed(2)}  (${comboCount})` : '',
    );

    const fraction = Math.max(0, Math.min(1, (this.map.totalLength - player.y) / this.map.totalLength));
    this.progressBarFill.setSize(DISPLAY.width * fraction, PROGRESS_BAR.height);
  }

  private renderHealthBar(): void {
    const fraction = Math.max(0, this.sim.state.player.health / this.vehicleConfig.health);
    this.healthBarFill.setSize(HEALTH_BAR.width * fraction, HEALTH_BAR.height);
    this.healthBarFill.setFillStyle(
      fraction < VEHICLE_COLLISION.lowHealthThreshold ? COLORS.healthBarFillLow : COLORS.healthBarFill,
    );
    this.healthLabel.setText(`${t('healthLabel', this.language)} ${Math.round(fraction * 100)}%`);
  }

  // sim x -> screen x: everything is shifted by the road's curve at its own y (see ui/roadCurve.ts).
  private screenX(x: number, y: number): number {
    return x + roadCurveX(y, this.map.totalLength);
  }

  // Decorative oncoming traffic on the opposite carriageway (see AMBIENT).
  private createAmbientTraffic(): void {
    this.ambient = [];
    const top = this.sim.state.player.y - DISPLAY.height * CAMERA_PLAYER_SCREEN_FRACTION - AMBIENT.spacing;
    const edges = computeRoadEdges(this.map.laneCountAt(this.sim.state.player.y));
    for (let lane = 0; lane < ROAD.oppositeLanes; lane++) {
      for (let k = 0; k < AMBIENT.perLane; k++) {
        const type = AMBIENT.types[(lane * 3 + k) % AMBIENT.types.length];
        const sprite = this.add.sprite(0, 0, TRAFFIC_TEXTURE[type]).setOrigin(0.5).setAlpha(AMBIENT.alpha);
        this.ambient.push({
          sprite,
          speed: AMBIENT.laneSpeeds[lane % AMBIENT.laneSpeeds.length],
          lane,
          laneX: edges.dividerRightX + ROAD.laneWidth * (lane + 0.5),
          y: top + k * AMBIENT.spacing + lane * (AMBIENT.spacing / 2) + Math.random() * 40,
        });
      }
    }
  }

  private renderAmbient(): void {
    const dt = Math.min(this.game.loop.delta, SIM.maxFrameDeltaMs) / 1000;
    const bottom = this.sim.state.player.y + DISPLAY.height * (1 - CAMERA_PLAYER_SCREEN_FRACTION);
    const total = this.map.totalLength;
    for (const entry of this.ambient) {
      entry.y += entry.speed * dt;
      // Recycle once well below the screen, back above the top, behind the lane's last vehicle.
      if (entry.y > bottom + AMBIENT.despawnBelow) {
        const laneTop = Math.min(...this.ambient.filter((other) => other.lane === entry.lane && other !== entry).map((other) => other.y));
        entry.y = laneTop - AMBIENT.spacing * (0.9 + Math.random() * 0.5);
      }
      entry.sprite.setPosition(this.screenX(entry.laneX, entry.y), entry.y);
      entry.sprite.setRotation(roadHeading(entry.y, total) + Math.PI);
      entry.sprite.setVisible(entry.y > 0); // nothing carries on past the finish barrier
    }
  }

  private applyCamera(): void {
    // Follow the road's bend under the player, so the car stays centred while the road swings ahead and behind.
    this.cameras.main.scrollX = roadCurveX(this.sim.state.player.y, this.map.totalLength);
    this.cameras.main.scrollY = this.sim.state.player.y - DISPLAY.height * CAMERA_PLAYER_SCREEN_FRACTION;
    this.updateRoadVisibility();
  }

  // Only the road chunks near the camera are drawn.
  private updateRoadVisibility(): void {
    const playerY = this.sim.state.player.y;
    const reach = DISPLAY.height + ROAD_CHUNK;
    for (const chunk of this.roadChunks) {
      chunk.graphics.setVisible(chunk.bottomY < playerY + reach && chunk.topY > playerY - reach);
    }
  }

  // A quad between two y values whose left/right edges follow the road's curve.
  private curvedQuad(graphics: Phaser.GameObjects.Graphics, left: number, right: number, y0: number, y1: number): void {
    const a = roadCurveX(y0, this.map.totalLength);
    const b = roadCurveX(y1, this.map.totalLength);
    graphics.fillPoints(
      [
        { x: left + a, y: y0 },
        { x: right + a, y: y0 },
        { x: right + b, y: y1 },
        { x: left + b, y: y1 },
      ],
      true,
    );
  }

  private chunkGraphics(y: number): Phaser.GameObjects.Graphics {
    const index = Math.floor(y / ROAD_CHUNK);
    const bottomY = index * ROAD_CHUNK;
    let chunk = this.roadChunks.find((c) => c.bottomY === bottomY);
    if (!chunk) {
      chunk = { graphics: this.add.graphics(), topY: bottomY + ROAD_CHUNK, bottomY };
      this.roadChunks.push(chunk);
    }
    return chunk.graphics;
  }

  // §7.2/§7.3: each segment draws at its own lane width (e.g. the 3-to-2-lane
  // merge), using RouteMap.segmentRanges. The road is drawn in short slices
  // that follow the curve, and ends at the finish barrier.
  private drawRoad(): void {
    const ranges = this.map.segmentRanges;
    const endY = -FINISH_BARRIER.thickness; // the barrier's far edge
    for (let index = 0; index < ranges.length; index++) {
      const { segment } = ranges[index];
      // The road runs a screen-height behind the start line so nothing black shows behind the car.
      const topY = ranges[index].topY + (index === 0 ? DISPLAY.height : 0);
      const bottomY = index === ranges.length - 1 ? endY : ranges[index].bottomY;
      const edges = computeRoadEdges(segment.lanes);

      let stripe = 0;
      for (let y1 = topY; y1 > bottomY; y1 -= ROAD_SLICE, stripe++) {
        const y0 = Math.max(bottomY, y1 - ROAD_SLICE);
        const graphics = this.chunkGraphics(y0);
        const quad = (left: number, right: number, color: number, alpha = 1): void => {
          graphics.fillStyle(color, alpha);
          this.curvedQuad(graphics, left, right, y0, y1);
        };

        quad(edges.roadLeftX, edges.footpathPlayerRightX, COLORS.footpath);
        quad(edges.footpathPlayerRightX, edges.dividerLeftX, COLORS.carriageway);
        // The divider is a solid barrier with hazard stripes along it.
        quad(edges.dividerLeftX, edges.dividerRightX, stripe % 2 === 0 ? 0x15171a : COLORS.divider);
        quad(edges.dividerRightX, edges.footpathOppositeLeftX, COLORS.carriageway);
        // The opposite carriageway is shaded so it reads as "not yours".
        quad(edges.dividerRightX, edges.footpathOppositeLeftX, 0x000000, OPPOSITE_SHADE_ALPHA);
        quad(edges.footpathOppositeLeftX, edges.roadRightX, COLORS.footpath);

        // Lane dashes: every other pair of slices.
        if (stripe % 3 === 0) {
          for (let lane = 1; lane < segment.lanes; lane++) {
            const x = edges.footpathPlayerRightX + ROAD.laneWidth * lane - LANE_MARKING.width / 2;
            quad(x, x + LANE_MARKING.width, COLORS.laneMarking);
          }
        }
      }
    }
    this.drawFinish();
  }

  // The end of the road: a chequered finish line and a red-and-white barrier
  // across the whole width, so the route has a clear, solid end.
  private drawFinish(): void {
    const edges = computeRoadEdges(this.map.laneCountAt(0));
    const graphics = this.chunkGraphics(0);
    const width = edges.roadRightX - edges.roadLeftX;

    const lineBottom = RUN.finish.length; // finish line sits where the finish zone begins
    const cells = Math.round(width / (FINISH_BARRIER.lineHeight / 2));
    const cell = width / cells;
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < cells; col++) {
        graphics.fillStyle((row + col) % 2 === 0 ? 0xffffff : 0x111111, 1);
        this.curvedQuad(
          graphics,
          edges.roadLeftX + col * cell,
          edges.roadLeftX + (col + 1) * cell,
          lineBottom - (row + 1) * (FINISH_BARRIER.lineHeight / 2),
          lineBottom - row * (FINISH_BARRIER.lineHeight / 2),
        );
      }
    }

    const blocks = Math.ceil(width / FINISH_BARRIER.stripe);
    for (let i = 0; i < blocks; i++) {
      graphics.fillStyle(i % 2 === 0 ? 0xd9362b : 0xf2f2f2, 1);
      this.curvedQuad(
        graphics,
        edges.roadLeftX + i * FINISH_BARRIER.stripe,
        Math.min(edges.roadRightX, edges.roadLeftX + (i + 1) * FINISH_BARRIER.stripe),
        -FINISH_BARRIER.thickness,
        0,
      );
    }
  }

  // §6: a translucent band spanning the full road width at each overbridge
  // crossing's y, drawn above traffic/pedestrians (depth) to read as a
  // structure above the road rather than a marking on it.
  private drawOverbridges(): void {
    const graphics = this.add.graphics().setDepth(OVERBRIDGE_VISUAL.depth);

    for (const crossing of this.map.crossings) {
      if (!crossing.overbridge) continue;

      const edges = computeRoadEdges(this.map.laneCountAt(crossing.y));
      graphics.fillStyle(COLORS.overbridgeBand, OVERBRIDGE_VISUAL.alpha);
      this.curvedQuad(
        graphics,
        edges.roadLeftX,
        edges.roadRightX,
        crossing.y - OVERBRIDGE_VISUAL.thickness / 2,
        crossing.y + OVERBRIDGE_VISUAL.thickness / 2,
      );
    }
  }

  // §7.3: load, parse and validate the map JSON. A throwaway demo map for
  // M4 (docs/progress.md) — the real Mohakhali-to-Banani route arrives M6.
  private loadMap(): RouteMap {
    const raw = this.cache.json.get('map');
    const result = validateSegments(raw);
    if (!result.valid) {
      throw new Error(`Invalid map data (${MAP_URL}): ${result.errors.join('; ')}`);
    }
    return new RouteMap(result.segments);
  }
}
