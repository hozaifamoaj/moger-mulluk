import { SCORING } from '../sim/config';
import type { Language } from '../settings';
import { t } from './strings';

// On wide (desktop/landscape) windows the portrait game leaves empty bars on
// both sides. index.html hosts two <aside> panels there; this fills them with
// the controls (left) and tips (right), in the player's language. Purely DOM
// presentation: CSS hides the panels again on narrow/portrait screens.
export function updateSidePanels(language: Language): void {
  const left = document.getElementById('side-left');
  const right = document.getElementById('side-right');
  if (!left || !right) return;

  fill(left, t('sideControlsTitle', language), [
    t('keyGas', language),
    t('keyBrake', language),
    t('keySteer', language),
    t('keyHorn', language),
    t('keyPause', language),
    t('keyStart', language),
  ]);

  const stars = t('howStars', language)
    .replace('{two}', String(SCORING.twoStarThreshold))
    .replace('{three}', String(SCORING.threeStarThreshold));
  fill(right, t('sideTipsTitle', language), [
    t('howGoal', language),
    t('howPedestrians', language),
    t('howHealth', language),
    t('howHorn', language),
    t('howNearMiss', language),
    stars,
  ]);
}

function fill(panel: HTMLElement, title: string, lines: readonly string[]): void {
  panel.replaceChildren();

  const heading = document.createElement('h2');
  heading.textContent = title;
  panel.appendChild(heading);

  for (const line of lines) {
    const p = document.createElement('p');
    p.textContent = line;
    panel.appendChild(p);
  }
}
