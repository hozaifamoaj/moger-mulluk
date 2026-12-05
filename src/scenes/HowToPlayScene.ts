import Phaser from 'phaser';
import { COMBO, DISPLAY, SCORING } from '../sim/config';
import { getSettings } from '../settings';
import * as storage from '../storage';
import { FONT_FAMILY, t, type StringKey } from '../ui/strings';
import { PEDESTRIAN_TEXTURE } from '../ui/sprites';
import { HOW_TO_PLAY_SEEN_KEY } from './MenuScene';

export interface HowToPlayData {
  next?: 'Menu' | 'VehicleSelect' | 'ChapterSelect';
}

const ICON_X = 70;
const TEXT_X = 120;
const TEXT_WIDTH = DISPLAY.width - TEXT_X - 30;

// A short "how to play" page: the goal, what the dots on the road are, what
// the two bars at the top mean, and how stars are earned. Shown automatically
// the first time Play is pressed, and from the Menu any time after.
export class HowToPlayScene extends Phaser.Scene {
  constructor() {
    super('HowToPlay');
  }

  create(data: HowToPlayData): void {
    const { language } = getSettings();
    const next = data?.next ?? 'Menu';
    const centerX = DISPLAY.width / 2;

    this.add.rectangle(0, 0, DISPLAY.width, DISPLAY.height, 0x111317, 1).setOrigin(0, 0);
    this.add
      .text(centerX, 90, t('howToPlay', language), { fontSize: '38px', color: '#ffffff', fontFamily: FONT_FAMILY })
      .setOrigin(0.5);

    let y = 170;
    const row = (icon: (iconY: number) => void, key: StringKey, replacements?: Record<string, string>): void => {
      let message = t(key, language);
      for (const [token, value] of Object.entries(replacements ?? {})) message = message.replace(token, value);

      const text = this.add
        .text(TEXT_X, y, message, {
          fontSize: '21px',
          color: '#e6e8eb',
          wordWrap: { width: TEXT_WIDTH },
          lineSpacing: 4,
          fontFamily: FONT_FAMILY,
        })
        .setOrigin(0, 0);
      icon(y + text.height / 2);
      y += Math.max(text.height, 40) + 34;
    };

    row((iy) => this.add.text(ICON_X, iy, '🏁', { fontSize: '34px' }).setOrigin(0.5), 'howGoal');

    row((iy) => {
      this.add.image(ICON_X - 14, iy, PEDESTRIAN_TEXTURE.waiting).setScale(1.8);
      this.add.image(ICON_X + 14, iy, PEDESTRIAN_TEXTURE.walking).setScale(1.8);
    }, 'howPedestrians');

    row((iy) => this.add.rectangle(ICON_X, iy, 56, 16, 0x55cc55).setStrokeStyle(2, 0x555b63), 'howHealth');
    row((iy) => this.add.rectangle(ICON_X, iy, 56, 16, 0x66ccff).setStrokeStyle(2, 0x555b63), 'howHorn');
    row((iy) => this.add.text(ICON_X, iy, '⚡', { fontSize: '32px' }).setOrigin(0.5), 'howNearMiss');
    row((iy) => this.add.text(ICON_X, iy, '🔥', { fontSize: '32px' }).setOrigin(0.5), 'howCombo', {
      '{window}': String(COMBO.windowSeconds),
      '{max}': String(COMBO.maxMultiplier),
    });
    row((iy) => this.add.text(ICON_X, iy, '★', { fontSize: '38px', color: '#ffee66' }).setOrigin(0.5), 'howStars', {
      '{two}': String(SCORING.twoStarThreshold),
      '{three}': String(SCORING.threeStarThreshold),
    });
    row((iy) => this.add.text(ICON_X, iy, '👻', { fontSize: '32px' }).setOrigin(0.5), 'howDaily');

    const done = (): void => {
      storage.set<boolean>(HOW_TO_PLAY_SEEN_KEY, true);
      this.scene.start(next);
    };
    this.add
      .text(centerX, DISPLAY.height - 110, t('gotIt', language), {
        fontSize: '30px',
        color: '#ffffff',
        backgroundColor: '#2a7a4f',
        padding: { x: 36, y: 14 },
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true })
      .on('pointerup', done);

    this.input.keyboard?.addKey('ENTER').on('down', done);
    this.input.keyboard?.addKey('ESC').on('down', done);
    this.input.keyboard?.addKey('SPACE').on('down', done);
  }
}
