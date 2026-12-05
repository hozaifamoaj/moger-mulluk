import Phaser from 'phaser';
import { DISPLAY } from '../sim/config';
import { getSettings } from '../settings';
import { FONT_FAMILY, t } from '../ui/strings';
import { CHAPTERS, getStory, isUnlocked, pick } from '../story/chapters';

const CARD = { width: 620, height: 210, gap: 24, top: 190 } as const;
const SELECTED_STROKE = 0xffee66;

// Story: pick a chapter. Chapters are always played in the car; the rules,
// scoring and leaderboard are the same as a normal run.
export class ChapterSelectScene extends Phaser.Scene {
  private selectedIndex = 0;
  private frames: Phaser.GameObjects.Rectangle[] = [];
  private unlocked: boolean[] = [];

  constructor() {
    super('ChapterSelect');
  }

  create(): void {
    const { language } = getSettings();
    const centerX = DISPLAY.width / 2;
    const story = getStory();
    this.frames = [];
    this.selectedIndex = 0;
    this.unlocked = CHAPTERS.map((chapter) => isUnlocked(chapter.id, story));

    this.add.rectangle(0, 0, DISPLAY.width, DISPLAY.height, 0x111317, 1).setOrigin(0, 0);
    this.add.text(centerX, 90, t('story', language), { fontSize: '38px', color: '#ffffff', fontFamily: FONT_FAMILY }).setOrigin(0.5);

    CHAPTERS.forEach((chapter, index) => {
      const top = CARD.top + index * (CARD.height + CARD.gap);
      const open = this.unlocked[index];
      const done = story.completed.includes(chapter.id);

      const frame = this.add
        .rectangle(centerX, top + CARD.height / 2, CARD.width, CARD.height, 0x24262b, 1)
        .setStrokeStyle(2, open ? 0x55cc55 : 0x555555)
        .setName(`chapter-${chapter.id}`);
      this.frames.push(frame);

      const textLeft = centerX - CARD.width / 2 + 24;
      this.add.text(textLeft, top + 18, `${t('chapterLabel', language)} ${index + 1}`, {
        fontSize: '16px',
        color: '#aab0b8',
        fontFamily: FONT_FAMILY,
      });
      this.add.text(textLeft, top + 44, pick(chapter.title, language), {
        fontSize: '30px',
        color: open ? '#ffffff' : '#777777',
        fontFamily: FONT_FAMILY,
      });
      this.add.text(textLeft, top + 92, open ? pick(chapter.blurb, language) : t('chapterLocked', language), {
        fontSize: '18px',
        color: open ? '#cccccc' : '#888888',
        wordWrap: { width: CARD.width - 48 },
        fontFamily: FONT_FAMILY,
      });

      if (open) {
        this.add.text(textLeft, top + CARD.height - 50, done ? `✓ ${t('chapterDone', language)}` : t('play', language), {
          fontSize: '22px',
          color: done ? '#55cc55' : '#ffffff',
          backgroundColor: done ? undefined : '#2a7a4f',
          padding: done ? undefined : { x: 18, y: 6 },
          fontFamily: FONT_FAMILY,
        });
        frame.setInteractive({ useHandCursor: true }).on('pointerup', () => this.start(index));
      }
    });

    this.add
      .text(centerX, DISPLAY.height - 80, t('back', language), {
        fontSize: '22px',
        color: '#ffffff',
        backgroundColor: '#444444',
        padding: { x: 20, y: 8 },
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true })
      .on('pointerup', () => this.scene.start('Menu'));

    const keyboard = this.input.keyboard;
    keyboard?.addKey('UP').on('down', () => this.move(-1));
    keyboard?.addKey('W').on('down', () => this.move(-1));
    keyboard?.addKey('DOWN').on('down', () => this.move(1));
    keyboard?.addKey('S').on('down', () => this.move(1));
    keyboard?.addKey('ENTER').on('down', () => this.start(this.selectedIndex));
    keyboard?.addKey('ESC').on('down', () => this.scene.start('Menu'));

    this.refresh();
  }

  private move(delta: number): void {
    this.selectedIndex = Math.min(CHAPTERS.length - 1, Math.max(0, this.selectedIndex + delta));
    this.refresh();
  }

  private refresh(): void {
    this.frames.forEach((frame, index) => {
      const selected = index === this.selectedIndex;
      frame.setStrokeStyle(selected ? 4 : 2, selected ? SELECTED_STROKE : this.unlocked[index] ? 0x55cc55 : 0x555555);
    });
  }

  private start(index: number): void {
    if (!this.unlocked[index]) return;
    this.scene.start('Game', { vehicleId: 'car', chapter: CHAPTERS[index].id });
  }
}
