import Phaser from 'phaser';
import { DISPLAY } from '../sim/config';
import { getClient } from '../online/client';
import { getSettings } from '../settings';
import { FONT_FAMILY, t } from '../ui/strings';
import { updateSidePanels } from '../ui/sidePanels';
import * as storage from '../storage';
import { dhakaDayNumber, getDaily, visibleStreak } from '../daily';

export const HOW_TO_PLAY_SEEN_KEY = 'seenHowTo';

export class MenuScene extends Phaser.Scene {
  constructor() {
    super('Menu');
  }

  create(): void {
    const { language } = getSettings();
    const centerX = DISPLAY.width / 2;
    updateSidePanels(language);

    this.add
      .text(centerX, 445, t('gameTitle', language), { fontSize: '48px', color: '#ffffff', fontFamily: FONT_FAMILY })
      .setOrigin(0.5);

    const playButton = this.add
      .text(centerX, 625, t('play', language), {
        fontSize: '32px',
        color: '#ffffff',
        backgroundColor: '#2a7a4f',
        padding: { x: 24, y: 12 },
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true })
      .setName('play-button');

    // First time through, show the short how-to-play screen before vehicle select.
    const play = () => {
      if (storage.get<boolean>(HOW_TO_PLAY_SEEN_KEY, false)) this.scene.start('VehicleSelect');
      else this.scene.start('HowToPlay', { next: 'VehicleSelect' });
    };
    playButton.on('pointerup', play);
    this.input.keyboard?.addKey('ENTER').on('down', play);
    this.input.keyboard?.addKey('SPACE').on('down', play);

    this.add
      .text(centerX, 580, t('startHint', language), { fontSize: '16px', color: '#8a9099', fontFamily: FONT_FAMILY })
      .setOrigin(0.5);

    const dailyButton = this.add
      .text(centerX, 695, t('dailyChallenge', language), {
        fontSize: '26px',
        color: '#111317',
        backgroundColor: '#ffee66',
        padding: { x: 24, y: 10 },
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true })
      .setName('daily-button');
    dailyButton.on('pointerup', () => this.scene.start('VehicleSelect', { daily: true }));

    const streak = visibleStreak(getDaily(), dhakaDayNumber(Date.now()));
    this.add
      .text(
        centerX,
        738,
        streak > 0 ? `${t('dailyStreakLabel', language)}: ${streak}` : t('dailyNewDay', language),
        { fontSize: '16px', color: '#ffee66', fontFamily: FONT_FAMILY },
      )
      .setOrigin(0.5);

    const storyButton = this.add
      .text(centerX, 795, t('story', language), {
        fontSize: '26px',
        color: '#ffffff',
        backgroundColor: '#7a4a2a',
        padding: { x: 24, y: 10 },
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true })
      .setName('story-button');
    storyButton.on('pointerup', () => {
      if (storage.get<boolean>(HOW_TO_PLAY_SEEN_KEY, false)) this.scene.start('ChapterSelect');
      else this.scene.start('HowToPlay', { next: 'ChapterSelect' });
    });

    const howButton = this.add
      .text(centerX, 865, t('howToPlay', language), {
        fontSize: '26px',
        color: '#ffffff',
        backgroundColor: '#444444',
        padding: { x: 24, y: 10 },
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true });
    howButton.on('pointerup', () => this.scene.start('HowToPlay', { next: 'Menu' }));

    const settingsButton = this.add
      .text(centerX, 935, t('settings', language), {
        fontSize: '26px',
        color: '#ffffff',
        backgroundColor: '#444444',
        padding: { x: 24, y: 10 },
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true });

    settingsButton.on('pointerup', () => this.scene.start('Settings'));

    // §10.2: Leaderboard is hidden entirely when Supabase isn't configured
    // (CLAUDE.md rule 12: missing env vars disable online features cleanly).
    if (getClient()) {
      const leaderboardButton = this.add
        .text(centerX, 1005, t('leaderboard', language), {
          fontSize: '26px',
          color: '#ffffff',
          backgroundColor: '#444444',
          padding: { x: 24, y: 10 },
          fontFamily: FONT_FAMILY,
        })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true });
      leaderboardButton.on('pointerup', () => this.scene.start('Leaderboard'));
    }

    // §3.2 Controls: shown here too for desktop players, since touch players
    // see the on-screen buttons directly instead.
    if (!this.sys.game.device.input.touch) {
      this.add
        .text(centerX, 1080, t('controlsHint', language), {
          fontSize: '18px',
          color: '#cccccc',
          fontFamily: FONT_FAMILY,
        })
        .setOrigin(0.5);
    }
  }
}
