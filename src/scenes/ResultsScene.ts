import Phaser from 'phaser';
import { DISPLAY, HEAT, SCORING } from '../sim/config';
import type { FailReason, PlayableVehicleId } from '../sim/types';
import * as storage from '../storage';
import { bestKey, getAllBests, persistUnlocks, totalStars, type BestResult } from '../vehicles';
import { getSettings, setSettings, type Language } from '../settings';
import { FONT_FAMILY, t, type StringKey } from '../ui/strings';
import { getClient } from '../online/client';
import { signInIfNeeded, submitScore, queryRank, type ScoreSubmission } from '../online/leaderboard';
import { buildScorePayload } from '../online/scorePayload';
import { enqueuePending } from '../online/pending';
import { showIdentityPrompt } from '../ui/identityPrompt';
import pkg from '../../package.json';
import { getDaily, recordDailyWin, saveDaily, todaysBest, visibleStreak } from '../daily';
import { saveGhost, type GhostData } from '../ghost';
import {
  getChapter,
  getStory,
  isUnlocked,
  nextChapter,
  pick,
  saveStory,
  withCompleted,
  type ChapterId,
} from '../story/chapters';

export interface ResultsData {
  outcome: 'win' | 'fail';
  failReason: FailReason | null;
  score: number;
  durationSeconds: number;
  nearMissCount: number;
  collisionCount: number;
  fineCount: number;
  peakHeat: number; // §3.6
  heatPenalty: number; // §9
  bestStreak: number; // §9 combo
  stars: 0 | 1 | 2 | 3;
  seed: number;
  vehicleId: PlayableVehicleId;
  dailyDay?: number | null; // set for daily challenge runs (Dhaka day number)
  ghost?: GhostData; // recorded path of a won run
  chapterId?: ChapterId | null; // set for story chapter runs
  ringBroken?: boolean; // chapter with a ring: lost on a real collision
}

const LEADERBOARD_VEHICLES: readonly PlayableVehicleId[] = ['car', 'motorcycle'];

const FAIL_REASON_LABEL: Record<FailReason, StringKey> = {
  time: 'failTime',
  wrecked: 'failWrecked',
  pedestrian: 'failPedestrian',
};

function formatDuration(seconds: number): string {
  const total = Math.floor(seconds);
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `${mm}:${ss.toString().padStart(2, '0')}`;
}

// §10.2 Results: win or fail reason, score, time, near misses, collisions,
// fines, stars, leaderboard rank; Retry, Change vehicle, Menu.
export class ResultsScene extends Phaser.Scene {
  private rankText!: Phaser.GameObjects.Text;

  constructor() {
    super('Results');
  }

  create(data: ResultsData): void {
    const { language } = getSettings();
    const centerX = DISPLAY.width / 2;

    // Opaque, since Game (and whatever's behind it) may still be active
    // underneath rather than stopped.
    this.add.rectangle(0, 0, DISPLAY.width, DISPLAY.height, 0x111317, 1).setOrigin(0, 0);

    // §9/§16: a failed run has no stars and isn't a "result" to best against.
    const previousBest = storage.get<BestResult | null>(bestKey(data.vehicleId), null);
    let isNewBest = false;
    if (data.outcome === 'win') {
      const key = bestKey(data.vehicleId);
      const best = storage.get<BestResult>(key, { score: -Infinity, stars: 0 });
      if (data.score > best.score) {
        storage.set<BestResult>(key, { score: data.score, stars: data.stars });
        isNewBest = true;
        if (data.ghost) saveGhost(data.vehicleId, null, data.ghost);
      }
      persistUnlocks(totalStars(getAllBests()));
    }
    const bestScore = isNewBest ? data.score : (previousBest?.score ?? null);

    // Daily challenge: its own per-day best and day streak.
    const dailyDay = data.dailyDay ?? null;
    let dailyLines: string[] = [];
    if (dailyDay !== null) {
      let daily = getDaily();
      let isNewDailyBest = false;
      if (data.outcome === 'win') {
        const recorded = recordDailyWin(daily, dailyDay, data.vehicleId, data.score);
        daily = recorded.state;
        isNewDailyBest = recorded.isNewBest;
        saveDaily(daily);
        if (isNewDailyBest && data.ghost) saveGhost(data.vehicleId, dailyDay, data.ghost);
      }
      const dailyBest = todaysBest(daily, dailyDay, data.vehicleId);
      dailyLines = [
        `${t('dailyBestLabel', language)}: ${dailyBest === null ? '—' : Math.round(dailyBest)}${isNewDailyBest ? '  ' + t('newBest', language) : ''}`,
        `${t('dailyStreakLabel', language)}: ${visibleStreak(daily, dailyDay)}`,
      ];
    }

    // Story chapter: record the win (which unlocks the next chapter) and pick the outcome line.
    const chapterId = data.chapterId ?? null;
    const chapter = chapterId === null ? null : getChapter(chapterId);
    let nextOpen: ChapterId | null = null;
    if (chapter) {
      let story = getStory();
      if (data.outcome === 'win') {
        story = withCompleted(story, chapter.id);
        saveStory(story);
      }
      const following = nextChapter(chapter.id);
      if (data.outcome === 'win' && following && isUnlocked(following.id, story)) nextOpen = following.id;
    }
    const outro = chapter
      ? data.outcome === 'win'
        ? pick(data.ringBroken && chapter.winRingLost ? chapter.winRingLost : chapter.win, language)
        : pick(chapter.fail[data.failReason ?? 'time'], language)
      : null;

    const title = data.outcome === 'win' ? t('finish', language) : t(FAIL_REASON_LABEL[data.failReason ?? 'time'], language);
    this.add
      .text(centerX, 150, title, {
        fontSize: '40px',
        color: data.outcome === 'win' ? '#55cc55' : '#cc5555',
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5);

    this.add
      .text(centerX, 210, '★'.repeat(data.stars) + '☆'.repeat(3 - data.stars), { fontSize: '32px', color: '#ffee66' })
      .setOrigin(0.5);

    // How stars are earned, so the empty stars aren't a mystery.
    const starsHelp =
      outro !== null
        ? outro
        : data.outcome === 'win'
        ? t('howStars', language)
            .replace('{two}', String(SCORING.twoStarThreshold))
            .replace('{three}', String(SCORING.threeStarThreshold))
        : t('failNoStars', language);
    this.add
      .text(centerX, 252, starsHelp, {
        fontSize: outro !== null ? '18px' : '16px',
        color: outro !== null ? '#ffee66' : '#aab0b8',
        align: 'center',
        wordWrap: { width: DISPLAY.width - 80 },
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5, 0);

    const lines = [
      `${t('scoreLabel', language)}: ${Math.round(data.score)}`,
      `${t('timeLabel', language)}: ${formatDuration(data.durationSeconds)}`,
      `${t('nearMissesLabel', language)}: ${data.nearMissCount}`,
      `${t('bestStreakLabel', language)}: ${data.bestStreak}`,
      `${t('collisionsLabel', language)}: ${data.collisionCount}`,
      `${t('finesLabel', language)}: ${data.fineCount}`,
      `${t('peakHeatLabel', language)}: ${'★'.repeat(data.peakHeat)}${'☆'.repeat(HEAT.maxLevel - data.peakHeat)}`,
      ...(data.outcome === 'win' ? [`${t('heatPenaltyLabel', language)}: −${data.heatPenalty}`] : []),
      `${t('bestLabel', language)}: ${bestScore === null ? '—' : Math.round(bestScore)}${isNewBest ? '  ' + t('newBest', language) : ''}`,
      ...dailyLines,
    ];
    this.add
      .text(centerX, outro !== null ? 336 : 310, lines.join('\n'), {
        fontSize: '22px',
        color: '#ffffff',
        align: 'center',
        lineSpacing: 6,
        fontFamily: FONT_FAMILY,
      })
      .setOrigin(0.5, 0);

    this.rankText = this.add
      .text(centerX, 700, '', { fontSize: '18px', color: '#ffee66', fontFamily: FONT_FAMILY })
      .setOrigin(0.5);

    // The leaderboard database only accepts the two original vehicles; the
    // Dhaka vehicles keep a local best score only.
    if (data.outcome === 'win' && LEADERBOARD_VEHICLES.includes(data.vehicleId)) void this.submitOnline(data, language);

    const makeButton = (y: number, label: string, onClick: () => void): void => {
      this.add
        .text(centerX, y, label, {
          fontSize: '26px',
          color: '#ffffff',
          backgroundColor: '#2a7a4f',
          padding: { x: 24, y: 10 },
          fontFamily: FONT_FAMILY,
        })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true })
        .on('pointerup', onClick);
    };

    const retry = () => this.scene.start('Game', { vehicleId: data.vehicleId, daily: dailyDay !== null, chapter: chapterId ?? undefined });
    const toMenu = () => this.scene.start('Menu');
    makeButton(750, t('retry', language), retry);
    if (chapter) {
      makeButton(810, nextOpen ? t('nextChapter', language) : t('chaptersButton', language), () =>
        nextOpen
          ? this.scene.start('Game', { vehicleId: 'car', chapter: nextOpen })
          : this.scene.start('ChapterSelect'),
      );
    } else {
      makeButton(810, t('changeVehicle', language), () => this.scene.start('VehicleSelect', { daily: dailyDay !== null }));
    }
    makeButton(870, t('menu', language), toMenu);

    // Keyboard: Enter or R retries straight away, Esc goes back to the menu.
    this.input.keyboard?.addKey('ENTER').on('down', retry);
    this.input.keyboard?.addKey('R').on('down', retry);
    this.input.keyboard?.addKey('ESC').on('down', toMenu);
    this.add
      .text(centerX, 930, t('retryHint', language), { fontSize: '16px', color: '#8a9099', fontFamily: FONT_FAMILY })
      .setOrigin(0.5);
  }

  // §10.2/§12.7: submits a win to the leaderboard. Nickname + a human check
  // are only ever asked for here, at the one moment a score is about to be
  // written — reading the leaderboard (Menu/LeaderboardScene) needs neither.
  private async submitOnline(data: ResultsData, language: Language): Promise<void> {
    const client = getClient();
    if (!client) return;

    const settings = getSettings();
    let nickname = settings.nickname;
    let signedIn = await signInIfNeeded(client);

    if (!nickname || !signedIn) {
      const result = await showIdentityPrompt({
        title: t('nicknamePromptTitle', language),
        nicknameLabel: t('nicknameLabel', language),
        confirmLabel: t('confirm', language),
        skipLabel: t('skip', language),
        errorMessages: {
          tooShort: t('nicknameTooShort', language),
          tooLong: t('nicknameTooLong', language),
          blocked: t('nicknameBlocked', language),
        },
        needsNickname: !nickname,
        needsCaptcha: !signedIn,
        initialNickname: nickname ?? undefined,
      });
      if (!result) return; // player skipped; no submission, no rank shown

      if (result.nickname !== null) {
        nickname = result.nickname;
        setSettings({ ...settings, nickname });
      }
      if (!signedIn) signedIn = await signInIfNeeded(client, result.captchaToken ?? undefined);
    }

    if (!nickname || !signedIn) return;

    const payload: ScoreSubmission | null = buildScorePayload(data, nickname, pkg.version);
    if (!payload) return;

    const submitResult = await submitScore(client, payload);
    if (!submitResult.ok) {
      if (submitResult.reason !== 'rate_limited') enqueuePending(payload);
      this.rankText.setText(t('leaderboardUnavailable', language));
      return;
    }

    const rank = await queryRank(client, payload.vehicle, payload.score);
    if (rank !== null) this.rankText.setText(`${t('rankLabel', language)}: #${rank}`);
  }
}
