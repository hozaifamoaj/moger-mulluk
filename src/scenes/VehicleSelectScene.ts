import Phaser from 'phaser';
import { DISPLAY, DISPLAY_UNITS, UNLOCKS, VEHICLES } from '../sim/config';
import type { PlayableVehicleId } from '../sim/types';
import { getAllBests, getUnlockedIds } from '../vehicles';
import { getSettings, type Language } from '../settings';
import { FONT_FAMILY, t, type StringKey } from '../ui/strings';
import { PLAYER_TEXTURE } from '../ui/sprites';

const VEHICLE_IDS: PlayableVehicleId[] = ['car', 'motorcycle'];

const VEHICLE_NAME_KEY: Record<PlayableVehicleId, StringKey> = {
  car: 'vehicleCar',
  motorcycle: 'vehicleMotorcycle',
};

const CARD = {
  width: 300,
  height: 440,
  gap: 40,
  top: 240,
  previewScale: 2.6, // preview only; real in-run sizes come from VEHICLES directly (rule 13)
  maxPreviewHeight: 170, // caps longer vehicles' preview so it can't overlap the name label below it
} as const;

const SELECTED_STROKE = 0xffee66;

// §10.2 Vehicle select: image, name, speed, handling, health, lock status.
// Per the approved plan, "handling" is shown as the raw config numbers
// (max speed, acceleration, steering, health) rather than a computed rating.
// Left/Right changes the highlighted vehicle, Enter starts it.
export class VehicleSelectScene extends Phaser.Scene {
  private selectedIndex = 0;
  private cardFrames: Phaser.GameObjects.Rectangle[] = [];
  private unlockedIds: PlayableVehicleId[] = [];

  constructor() {
    super('VehicleSelect');
  }

  create(): void {
    const { language } = getSettings();
    const centerX = DISPLAY.width / 2;
    this.unlockedIds = getUnlockedIds();
    this.cardFrames = [];
    this.selectedIndex = 0;

    this.add.rectangle(0, 0, DISPLAY.width, DISPLAY.height, 0x111317, 1).setOrigin(0, 0);
    this.add
      .text(centerX, 120, t('vehicleSelectTitle', language), {
        fontSize: '36px',
        color: '#ffffff',
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5);

    const totalWidth = VEHICLE_IDS.length * CARD.width + (VEHICLE_IDS.length - 1) * CARD.gap;
    let x = centerX - totalWidth / 2 + CARD.width / 2;

    for (const id of VEHICLE_IDS) {
      this.drawCard(id, x, language, this.unlockedIds.includes(id));
      x += CARD.width + CARD.gap;
    }

    const back = this.add
      .text(centerX, DISPLAY.height - 60, t('back', language), {
        fontSize: '22px',
        color: '#ffffff',
        backgroundColor: '#444444',
        padding: { x: 20, y: 8 },
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true });
    back.on('pointerup', () => this.scene.start('Menu'));

    const keyboard = this.input.keyboard;
    keyboard?.addKey('LEFT').on('down', () => this.moveSelection(-1));
    keyboard?.addKey('A').on('down', () => this.moveSelection(-1));
    keyboard?.addKey('RIGHT').on('down', () => this.moveSelection(1));
    keyboard?.addKey('D').on('down', () => this.moveSelection(1));
    keyboard?.addKey('ENTER').on('down', () => this.startSelected());
    keyboard?.addKey('ESC').on('down', () => this.scene.start('Menu'));

    this.refreshSelection();
  }

  private moveSelection(delta: number): void {
    this.selectedIndex = (this.selectedIndex + delta + VEHICLE_IDS.length) % VEHICLE_IDS.length;
    this.refreshSelection();
  }

  private refreshSelection(): void {
    this.cardFrames.forEach((frame, index) => {
      const unlocked = this.unlockedIds.includes(VEHICLE_IDS[index]);
      const selected = index === this.selectedIndex;
      frame.setStrokeStyle(selected ? 4 : 2, selected ? SELECTED_STROKE : unlocked ? 0x55cc55 : 0x555555);
    });
  }

  private startSelected(): void {
    const id = VEHICLE_IDS[this.selectedIndex];
    if (this.unlockedIds.includes(id)) this.scene.start('Game', { vehicleId: id });
  }

  private drawCard(id: PlayableVehicleId, x: number, language: Language, unlocked: boolean): void {
    const config = VEHICLES[id];
    const top = CARD.top;
    const best = getAllBests()[id];

    const frame = this.add
      .rectangle(x, top + CARD.height / 2, CARD.width, CARD.height, 0x24262b, 1)
      .setStrokeStyle(2, unlocked ? 0x55cc55 : 0x555555);
    this.cardFrames.push(frame);

    // The actual in-game sprite, not a placeholder box.
    const scale = Math.min(CARD.previewScale, CARD.maxPreviewHeight / config.length);
    this.add
      .image(x, top + 100, PLAYER_TEXTURE[id])
      .setScale(scale)
      .setAlpha(unlocked ? 1 : 0.3);

    this.add
      .text(x, top + 200, t(VEHICLE_NAME_KEY[id], language), { fontSize: '26px', color: '#ffffff', fontFamily: FONT_FAMILY })
      .setOrigin(0.5);

    const stats = [
      `${t('maxSpeedLabel', language)}: ${Math.round(config.maxSpeed * DISPLAY_UNITS.kmhPerPxPerSecond)} ${t('kmh', language)}`,
      `${t('accelerationLabel', language)}: ${config.acceleration}`,
      `${t('steeringLabel', language)}: ${config.steerRate}`,
      `${t('healthLabel', language)}: ${config.health}`,
      `${t('bestLabel', language)}: ${best ? Math.round(best.score) : '—'}`,
    ];
    this.add
      .text(x, top + 240, stats.join('\n'), {
        fontSize: '17px',
        color: '#cccccc',
        align: 'center',
        lineSpacing: 6,
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5, 0);

    if (unlocked) {
      const button = this.add
        .text(x, top + CARD.height - 40, t('play', language), {
          fontSize: '22px',
          color: '#ffffff',
          backgroundColor: '#2a7a4f',
          padding: { x: 20, y: 8 },
          fontFamily: FONT_FAMILY,
        })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true })
        .setName(`select-${id}-button`);
      button.on('pointerup', () => this.scene.start('Game', { vehicleId: id }));
    } else {
      this.add
        .text(x, top + CARD.height - 40, `${t('locked', language)}: ${UNLOCKS[id]} ${t('starsNeeded', language)}`, {
          fontSize: '16px',
          color: '#999999',
          align: 'center',
          fontFamily: FONT_FAMILY,
        })
        .setOrigin(0.5);
    }
  }
}
