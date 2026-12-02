import { test, expect, type Page } from '@playwright/test';
import type { Game } from 'phaser';

declare global {
  interface Window {
    __game?: Game;
  }
}

interface SimView {
  state: { player: { y: number; speed: number }; elapsedSeconds: number };
}

// Starts a run directly (skipping menus) and waits out the 3s countdown + GO flash.
async function startRun(page: Page, vehicleId = 'car'): Promise<void> {
  await page.goto('/?seed=7');
  await page.waitForFunction(() => window.__game?.scene.isActive('Menu') === true);
  await page.evaluate((id) => window.__game!.scene.getScene('Menu').scene.start('Game', { vehicleId: id }), vehicleId);
  await page.waitForFunction(() => window.__game?.scene.isActive('Game') === true);
  await page.waitForFunction(() => {
    const scene = window.__game!.scene.getScene('Game') as unknown as { sim: SimView };
    return scene.sim.state.elapsedSeconds > 0.2;
  }, undefined, { timeout: 10000 });
}

async function player(page: Page): Promise<{ y: number; speed: number }> {
  return page.evaluate(() => {
    const scene = window.__game!.scene.getScene('Game') as unknown as { sim: SimView };
    const { y, speed } = scene.sim.state.player;
    return { y, speed };
  });
}

test('holding brake at the start never rolls the car off the road', async ({ page }) => {
  await startRun(page);
  const before = await player(page);

  await page.keyboard.down('s');
  await page.waitForTimeout(2500);
  await page.keyboard.up('s');

  const after = await player(page);
  // Reverse is allowed after the hold, but the start wall stops it: never past the car's own half-length.
  expect(after.y - before.y).toBeLessThan(250);
  expect(after.y).toBeLessThan(await page.evaluate(() => (window.__game!.scene.getScene('Game') as unknown as { map: { totalLength: number } }).map.totalLength));
});

test('car sits at exactly zero speed with no pedals pressed', async ({ page }) => {
  await startRun(page);
  await page.waitForTimeout(1000);
  expect((await player(page)).speed).toBe(0);
});

test('releasing gas coasts to exactly zero', async ({ page }) => {
  await startRun(page);
  await page.keyboard.down('w');
  await page.waitForTimeout(1200);
  await page.keyboard.up('w');
  expect(Math.abs((await player(page)).speed)).toBeGreaterThan(0);
  await page.waitForTimeout(4000);
  expect((await player(page)).speed).toBe(0);
});

test('hiding the tab opens the Pause overlay and the timer stops', async ({ page }) => {
  await startRun(page);

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => window.__game?.scene.isActive('Pause') === true);

  const t1 = await page.evaluate(() => (window.__game!.scene.getScene('Game') as unknown as { sim: SimView }).sim.state.elapsedSeconds);
  await page.waitForTimeout(800);
  const t2 = await page.evaluate(() => (window.__game!.scene.getScene('Game') as unknown as { sim: SimView }).sim.state.elapsedSeconds);
  expect(t2).toBe(t1);
});

test('Esc pauses and Esc/Enter resumes', async ({ page }) => {
  await startRun(page);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__game?.scene.isActive('Pause') === true);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__game?.scene.isActive('Pause') === false && window.__game?.scene.isActive('Game') === true);
});

test('Play responds on the very first click after load', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__game?.scene.isActive('Menu') === true);
  const target = await page.evaluate(() => {
    const game = window.__game!;
    const obj = game.scene.getScene('Menu').children.getByName('play-button') as Phaser.GameObjects.Text;
    const b = obj.getBounds();
    const r = game.canvas.getBoundingClientRect();
    return { x: r.left + (b.x + b.width / 2) * (r.width / game.scale.width), y: r.top + (b.y + b.height / 2) * (r.height / game.scale.height) };
  });
  await page.mouse.click(target.x, target.y);
  await page.waitForFunction(() => window.__game?.scene.isActive('HowToPlay') === true || window.__game?.scene.isActive('VehicleSelect') === true);
});
