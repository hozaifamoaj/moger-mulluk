import Phaser from 'phaser';
import { DISPLAY } from './sim/config';
import { BootScene } from './scenes/BootScene';
import { MenuScene } from './scenes/MenuScene';
import { VehicleSelectScene } from './scenes/VehicleSelectScene';
import { ChapterSelectScene } from './scenes/ChapterSelectScene';
import { HowToPlayScene } from './scenes/HowToPlayScene';
import { SettingsScene } from './scenes/SettingsScene';
import { GameScene } from './scenes/GameScene';
import { PauseScene } from './scenes/PauseScene';
import { ResultsScene } from './scenes/ResultsScene';
import { LeaderboardScene } from './scenes/LeaderboardScene';

const game = new Phaser.Game({
  type: Phaser.AUTO,
  width: DISPLAY.width,
  height: DISPLAY.height,
  parent: 'app',
  backgroundColor: '#111317',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  scene: [BootScene, MenuScene, HowToPlayScene, VehicleSelectScene, ChapterSelectScene, SettingsScene, GameScene, PauseScene, ResultsScene, LeaderboardScene],
});

// §3.5: the game pauses automatically when the browser tab is hidden or the
// window loses focus. This opens the normal Pause overlay on the running Game
// scene rather than silently pausing it: a silently paused scene is no longer
// "active", so the old resume-on-visible loop never found it and the game
// stayed frozen with no way back.
function pauseIfPlaying(): void {
  const game_ = game.scene.getScene('Game') as GameScene | null;
  if (game_ && game.scene.isActive('Game')) game_.requestPause();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseIfPlaying();
});
window.addEventListener('blur', pauseIfPlaying);

// Phaser sizes the canvas once at boot; if the page layout settles afterwards
// (fonts, scrollbars, mobile address bar) pointer coordinates can be off until
// a manual refresh. Re-measure once everything has loaded and on every resize.
window.addEventListener('load', () => game.scale.refresh());
window.addEventListener('resize', () => game.scale.refresh());

// Expose the game instance for Playwright e2e tests (see e2e/). `import.meta.env.DEV`
// is replaced at build time, so this branch — and the reference to `game` — is dropped
// from production builds entirely; it never ships.
if (import.meta.env.DEV) {
  (window as Window & { __game?: Phaser.Game }).__game = game;
}
