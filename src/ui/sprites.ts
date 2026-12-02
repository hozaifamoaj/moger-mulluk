// M9 / §11: stylised top-down sprites, generated procedurally at boot time
// instead of loaded from image files (see docs/progress.md's M9 entry for
// why — no image-generation tool is available in this environment, and
// generating textures in code avoids adding any licensed/CC0 binary assets
// to a now-public repo). Every texture is sized exactly from VEHICLES /
// TRAFFIC / PEDESTRIAN in src/sim/config.ts (rule 13: sizes don't change).
//
// Orientation: heading 0 moves toward -y (src/sim/vehicle.ts), and Phaser
// draws a sprite's texture unrotated at rotation 0 with its top edge toward
// -y. So every vehicle texture below is drawn "front" (headlights/nose) at
// y=0, matching the rectangle convention it replaces.
import Phaser from 'phaser';
import { PEDESTRIAN, TRAFFIC, VEHICLES } from '../sim/config';
import type { PlayableVehicleId, TrafficVehicleType } from '../sim/types';

export const PLAYER_TEXTURE: Record<PlayableVehicleId, string> = {
  car: 'sprite-player-car',
  motorcycle: 'sprite-player-motorcycle',
  cng: 'sprite-player-cng',
  rickshaw: 'sprite-player-rickshaw',
  bus: 'sprite-player-bus',
};

export const TRAFFIC_TEXTURE: Record<TrafficVehicleType, string> = {
  car: 'sprite-traffic-car',
  bus: 'sprite-traffic-bus',
  rickshaw: 'sprite-traffic-rickshaw',
  cng: 'sprite-traffic-cng',
  motorcycle: 'sprite-traffic-motorcycle',
  parked: 'sprite-traffic-parked',
  police: 'sprite-traffic-police',
  barrier: 'sprite-traffic-barrier',
};

// Decorative far-carriageway traffic: just a faint silhouette and a pair of
// headlights, so it reads as scenery rather than as vehicles.
export const AMBIENT_TEXTURE = 'sprite-ambient-lights';

export const PEDESTRIAN_TEXTURE = {
  waiting: 'sprite-ped-waiting',
  walking: 'sprite-ped-walking',
  overbridge: 'sprite-ped-overbridge',
} as const;

interface CarPalette {
  body: number;
  glass: number;
  light: number;
}

// Headlights are amber with a dark rim so they stay visible on the white body.
const PLAYER_CAR_PALETTE: CarPalette = { body: 0xe6e6e6, glass: 0x33475c, light: 0xff9500 };
const TRAFFIC_CAR_PALETTE: CarPalette = { body: 0x5588ff, glass: 0x1f2c3d, light: 0xfff2a8 };
const PARKED_PALETTE: CarPalette = { body: 0x7a7a7a, glass: 0x4a4a4a, light: 0x7a7a7a };
// §5.5: police cars are dark blue with a red/blue light bar so they read at a glance.
const POLICE_PALETTE: CarPalette = { body: 0x1f3a6e, glass: 0x0f1a30, light: 0xffffff };

function darken(color: number, factor: number): number {
  const r = Math.round(((color >> 16) & 0xff) * factor);
  const g = Math.round(((color >> 8) & 0xff) * factor);
  const b = Math.round((color & 0xff) * factor);
  return (r << 16) | (g << 8) | b;
}

function drawCar(g: Phaser.GameObjects.Graphics, key: string, w: number, l: number, palette: CarPalette, lightsOn: boolean): void {
  drawCarBody(g, w, l, palette, lightsOn);
  g.generateTexture(key, w, l);
}

// Draws the car shapes without generating the texture, so callers can add details first.
function drawCarBody(g: Phaser.GameObjects.Graphics, w: number, l: number, palette: CarPalette, lightsOn: boolean): void {
  g.clear();
  g.fillStyle(palette.body, 1);
  g.fillRoundedRect(0, 0, w, l, Math.min(w, l) * 0.18);
  g.fillStyle(palette.glass, 1);
  g.fillRoundedRect(w * 0.15, l * 0.12, w * 0.7, l * 0.18, 2); // windshield (front)
  g.fillRoundedRect(w * 0.15, l * 0.78, w * 0.7, l * 0.12, 2); // rear glass
  if (lightsOn) {
    g.fillStyle(0x1a1a1a, 1); // dark rim
    g.fillCircle(w * 0.2, l * 0.06, w * 0.14);
    g.fillCircle(w * 0.8, l * 0.06, w * 0.14);
    g.fillStyle(palette.light, 1);
    g.fillCircle(w * 0.2, l * 0.06, w * 0.1);
    g.fillCircle(w * 0.8, l * 0.06, w * 0.1);
  }
}

interface MotoPalette {
  body: number;
  light: number;
  seat: number;
}

const PLAYER_MOTO_PALETTE: MotoPalette = { body: 0xe6e6e6, light: 0xff9500, seat: 0x2a2a2a };
const TRAFFIC_MOTO_PALETTE: MotoPalette = { body: 0xff5577, light: 0xfff2a8, seat: 0x2a2a2a };

function drawMotorcycle(g: Phaser.GameObjects.Graphics, key: string, w: number, l: number, palette: MotoPalette): void {
  g.clear();
  g.fillStyle(0x1a1a1a, 1); // wheels (front and rear tyres)
  g.fillRoundedRect(w * 0.38, 0, w * 0.24, l * 0.2, 2);
  g.fillRoundedRect(w * 0.38, l * 0.8, w * 0.24, l * 0.2, 2);
  g.fillStyle(palette.body, 1);
  g.fillRoundedRect(w * 0.22, l * 0.1, w * 0.56, l * 0.8, w * 0.2);
  g.fillStyle(palette.seat, 1);
  g.fillRect(w * 0.3, l * 0.58, w * 0.4, l * 0.26);
  g.fillStyle(0x1a1a1a, 1); // handlebar
  g.fillRect(0, l * 0.24, w, w * 0.12);
  g.fillStyle(0x3d5afe, 1); // rider's helmet, seen from above
  g.fillCircle(w * 0.5, l * 0.46, w * 0.26);
  g.fillStyle(0x1a1a1a, 1); // headlight rim
  g.fillCircle(w * 0.5, l * 0.12, w * 0.24);
  g.fillStyle(palette.light, 1);
  g.fillCircle(w * 0.5, l * 0.12, w * 0.18);
  g.generateTexture(key, w, l);
}

function drawBus(g: Phaser.GameObjects.Graphics, key: string, w: number, l: number, body = 0xffaa33): void {
  g.clear();
  g.fillStyle(body, 1);
  g.fillRoundedRect(0, 0, w, l, Math.min(w, l) * 0.12);
  g.fillStyle(0xcc3333, 1); // painted stripe, common on Dhaka buses
  g.fillRect(0, l * 0.44, w, l * 0.07);
  g.fillStyle(0x224477, 1);
  g.fillRoundedRect(w * 0.18, l * 0.03, w * 0.64, l * 0.08, 2); // windshield
  const windowCount = 6;
  const span = l * 0.32;
  const start = l * 0.56;
  for (let i = 0; i < windowCount; i++) {
    const y = start + (span / windowCount) * i;
    g.fillRoundedRect(w * 0.1, y, w * 0.16, l * (span / windowCount) * 0.6, 1);
    g.fillRoundedRect(w * 0.74, y, w * 0.16, l * (span / windowCount) * 0.6, 1);
  }
  g.generateTexture(key, w, l);
}

function drawRickshaw(g: Phaser.GameObjects.Graphics, key: string, w: number, l: number, canopy = 0x33cc88): void {
  g.clear();
  g.fillStyle(0x111111, 1); // wheels peeking from under the canopy
  g.fillCircle(w * 0.08, l * 0.62, w * 0.14);
  g.fillCircle(w * 0.92, l * 0.62, w * 0.14);
  g.fillStyle(canopy, 1); // painted canopy over the passenger seat (rear)
  g.fillEllipse(w / 2, l * 0.62, w * 0.98, l * 0.58);
  g.fillStyle(0x225533, 1); // driver's seat/frame (front)
  g.fillRoundedRect(w * 0.3, l * 0.04, w * 0.4, l * 0.3, 3);
  g.generateTexture(key, w, l);
}

function drawCng(g: Phaser.GameObjects.Graphics, key: string, w: number, l: number, body = 0x1f9e52): void {
  g.clear();
  g.fillStyle(body, 1); // three-wheeler body
  g.fillRoundedRect(w * 0.04, l * 0.16, w * 0.92, l * 0.8, Math.min(w, l) * 0.12);
  g.fillTriangle(w * 0.18, l * 0.16, w * 0.82, l * 0.16, w * 0.5, 0); // tapered nose
  g.fillStyle(0x111111, 1); // black roof patch
  g.fillRoundedRect(w * 0.14, l * 0.22, w * 0.72, l * 0.34, 2);
  g.generateTexture(key, w, l);
}

function drawPedestrian(g: Phaser.GameObjects.Graphics, key: string, color: number): void {
  g.clear();
  const r = PEDESTRIAN.radius;
  g.fillStyle(0xffffff, 1); // white outline so people read clearly against the dark road
  g.fillCircle(r, r, r);
  g.fillStyle(darken(color, 0.65), 1); // shoulders (top-down shadow ring)
  g.fillCircle(r, r, r - 1.5);
  g.fillStyle(color, 1); // head
  g.fillCircle(r, r, r * 0.6);
  g.generateTexture(key, r * 2, r * 2);
}

function drawPolice(g: Phaser.GameObjects.Graphics, key: string, w: number, l: number): void {
  drawCarBody(g, w, l, POLICE_PALETTE, true);
  g.fillStyle(0xe03131, 1); // light bar: red left, blue right
  g.fillRect(w * 0.18, l * 0.42, w * 0.32, l * 0.1);
  g.fillStyle(0x339af0, 1);
  g.fillRect(w * 0.5, l * 0.42, w * 0.32, l * 0.1);
  g.generateTexture(key, w, l);
}

// §5.5: a roadblock piece is a plain striped rectangle; GameScene stretches it
// to each piece's exact width and length.
function drawBarrier(g: Phaser.GameObjects.Graphics, key: string): void {
  const w = 32;
  const l = 24;
  g.clear();
  g.fillStyle(0xf2f2f2, 1);
  g.fillRect(0, 0, w, l);
  g.fillStyle(0xe03131, 1);
  for (let x = 0; x < w; x += 16) g.fillRect(x, 0, 8, l);
  g.generateTexture(key, w, l);
}

/**
 * Generates every texture used by GameScene into Phaser's shared
 * TextureManager. Runs once at Boot, before Menu/Game use any of these
 * keys — cheap one-time work, not inside the game loop (rule 10).
 */
export function buildSprites(scene: Phaser.Scene): void {
  const g = scene.make.graphics({});

  drawCar(g, PLAYER_TEXTURE.car, VEHICLES.car.width, VEHICLES.car.length, PLAYER_CAR_PALETTE, true);
  drawMotorcycle(g, PLAYER_TEXTURE.motorcycle, VEHICLES.motorcycle.width, VEHICLES.motorcycle.length, PLAYER_MOTO_PALETTE);

  drawCar(g, TRAFFIC_TEXTURE.car, TRAFFIC.car.width, TRAFFIC.car.length, TRAFFIC_CAR_PALETTE, true);
  drawCar(g, TRAFFIC_TEXTURE.parked, TRAFFIC.parked.width, TRAFFIC.parked.length, PARKED_PALETTE, false);
  drawMotorcycle(g, TRAFFIC_TEXTURE.motorcycle, TRAFFIC.motorcycle.width, TRAFFIC.motorcycle.length, TRAFFIC_MOTO_PALETTE);
  drawBus(g, TRAFFIC_TEXTURE.bus, TRAFFIC.bus.width, TRAFFIC.bus.length);
  drawPolice(g, TRAFFIC_TEXTURE.police, TRAFFIC.police.width, TRAFFIC.police.length);
  drawBarrier(g, TRAFFIC_TEXTURE.barrier);
  // Player versions of the Dhaka vehicles use distinct colours so they never blend into traffic.
  drawCng(g, PLAYER_TEXTURE.cng, VEHICLES.cng.width, VEHICLES.cng.length, 0xffd43b);
  drawRickshaw(g, PLAYER_TEXTURE.rickshaw, VEHICLES.rickshaw.width, VEHICLES.rickshaw.length, 0xff6fa5);
  drawBus(g, PLAYER_TEXTURE.bus, VEHICLES.bus.width, VEHICLES.bus.length, 0x4dabf7);
  drawRickshaw(g, TRAFFIC_TEXTURE.rickshaw, TRAFFIC.rickshaw.width, TRAFFIC.rickshaw.length);
  drawCng(g, TRAFFIC_TEXTURE.cng, TRAFFIC.cng.width, TRAFFIC.cng.length);

  // Oncoming headlight pair; the front faces +y (toward the player), so the lights are at the bottom.
  g.clear();
  g.fillStyle(0x000000, 0.35);
  g.fillRoundedRect(4, 0, 26, 40, 6);
  g.fillStyle(0xfff2c0, 0.25);
  g.fillCircle(9, 36, 8);
  g.fillCircle(25, 36, 8);
  g.fillStyle(0xfff6d8, 1);
  g.fillCircle(9, 36, 3);
  g.fillCircle(25, 36, 3);
  g.generateTexture(AMBIENT_TEXTURE, 34, 44);

  drawPedestrian(g, PEDESTRIAN_TEXTURE.waiting, 0xffcc00);
  drawPedestrian(g, PEDESTRIAN_TEXTURE.walking, 0xff9966);
  drawPedestrian(g, PEDESTRIAN_TEXTURE.overbridge, 0xaaaaaa);

  g.destroy();
}
