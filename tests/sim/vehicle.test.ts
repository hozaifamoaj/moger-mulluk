import { describe, expect, it } from 'vitest';
import { applyHealthRegen, stepVehicle, turnFactor } from '../../src/sim/vehicle';
import { VEHICLES, SIM, MOVEMENT, HEALTH_REGEN } from '../../src/sim/config';
import type { Input, PlayerVehicleState } from '../../src/sim/types';

const car = VEHICLES.car;
const dt = SIM.stepSeconds;

function freshState(overrides: Partial<PlayerVehicleState> = {}): PlayerVehicleState {
  return { x: 0, y: 0, heading: 0, speed: 0, health: car.health, kerbCooldown: 0, fineActive: false, reverseHold: 0, ...overrides };
}

const noInput: Input = { throttle: 0, brake: 0, steer: 0, horn: false };

describe('stepVehicle', () => {
  it('reaches max speed under full throttle and never exceeds it', () => {
    let state = freshState();
    const input: Input = { ...noInput, throttle: 1 };
    for (let i = 0; i < 1000; i++) {
      state = stepVehicle(state, input, car, dt);
      expect(state.speed).toBeLessThanOrEqual(car.maxSpeed);
    }
    expect(state.speed).toBeCloseTo(car.maxSpeed, 5);
  });

  it('braking stops the car, then reverses it, capped at reverseMax', () => {
    let state = freshState({ speed: car.maxSpeed });
    const input: Input = { ...noInput, brake: 1 };

    // Brake long enough to pass through 0 and reach reverseMax.
    for (let i = 0; i < 2000; i++) {
      state = stepVehicle(state, input, car, dt);
      expect(state.speed).toBeGreaterThanOrEqual(-car.reverseMax);
    }
    expect(state.speed).toBeCloseTo(-car.reverseMax, 5);
  });

  it('does not change heading while stationary, even with steering input', () => {
    const state = freshState({ speed: 0 });
    const input: Input = { ...noInput, steer: 1 };
    const next = stepVehicle(state, input, car, dt);
    expect(next.heading).toBe(state.heading);
  });

  it('turns faster at low speed than at max speed', () => {
    const lowSpeedFactor = turnFactor(10, car.maxSpeed);
    const maxSpeedFactor = turnFactor(car.maxSpeed, car.maxSpeed);
    expect(lowSpeedFactor).toBeGreaterThan(maxSpeedFactor);

    const lowSpeedState = freshState({ speed: 10 });
    const maxSpeedState = freshState({ speed: car.maxSpeed });
    const input: Input = { ...noInput, steer: 1 };

    const lowNext = stepVehicle(lowSpeedState, input, car, dt);
    const maxNext = stepVehicle(maxSpeedState, input, car, dt);
    const lowDelta = Math.abs(lowNext.heading - lowSpeedState.heading);
    const maxDelta = Math.abs(maxNext.heading - maxSpeedState.heading);
    expect(lowDelta).toBeGreaterThan(maxDelta);
  });

  it('turnFactor is zero at a standstill', () => {
    expect(turnFactor(0, car.maxSpeed)).toBe(0);
  });

  it('braking while rolling forward stops at exactly zero and does not reverse on its own', () => {
    let state = freshState({ speed: 100 });
    const input: Input = { ...noInput, brake: 1 };
    for (let i = 0; i < 20; i++) state = stepVehicle(state, input, car, dt);
    expect(state.speed).toBe(0);
    expect(state.y).toBeLessThan(0); // it moved forward while slowing
  });

  it('only reverses after the brake has been held at rest for the hold time', () => {
    let state = freshState();
    const input: Input = { ...noInput, brake: 1 };
    const holdSteps = Math.floor(MOVEMENT.reverseHoldSeconds / dt);
    for (let i = 0; i < holdSteps - 2; i++) state = stepVehicle(state, input, car, dt);
    expect(state.speed).toBe(0);
    for (let i = 0; i < 30; i++) state = stepVehicle(state, input, car, dt);
    expect(state.speed).toBeLessThan(0);
  });

  it('releasing the brake before the hold time resets it', () => {
    let state = freshState();
    for (let i = 0; i < 10; i++) state = stepVehicle(state, { ...noInput, brake: 1 }, car, dt);
    state = stepVehicle(state, noInput, car, dt);
    expect(state.reverseHold).toBe(0);
  });

  it('coasts to a true standstill when no pedal is held', () => {
    let state = freshState({ speed: car.maxSpeed });
    let previous = state.speed;
    for (let i = 0; i < 600; i++) {
      state = stepVehicle(state, noInput, car, dt);
      expect(state.speed).toBeLessThanOrEqual(previous);
      previous = state.speed;
    }
    expect(state.speed).toBe(0);
  });

  it('snaps tiny leftover speed (positive or negative) to exactly zero', () => {
    expect(stepVehicle(freshState({ speed: 3 }), noInput, car, dt).speed).toBe(0);
    expect(stepVehicle(freshState({ speed: -3 }), noInput, car, dt).speed).toBe(0);
  });
});

describe('applyHealthRegen', () => {
  const max = 100;
  const moving = 200;

  it('does nothing before the crash-free period has passed', () => {
    const result = applyHealthRegen(50, max, 1, moving, false, dt);
    expect(result.health).toBe(50);
    expect(result.secondsSinceDamage).toBeCloseTo(1 + dt, 10);
  });

  it('repairs health after the crash-free period, while moving', () => {
    const result = applyHealthRegen(50, max, HEALTH_REGEN.crashFreeSeconds, moving, false, dt);
    expect(result.health).toBeGreaterThan(50);
  });

  it('never exceeds max health', () => {
    expect(applyHealthRegen(99.999, max, 999, moving, false, 1).health).toBe(max);
  });

  it('does not repair while stopped, so idling cannot be farmed', () => {
    expect(applyHealthRegen(50, max, 999, 0, false, dt).health).toBe(50);
  });

  it('resets the counter whenever damage is taken', () => {
    expect(applyHealthRegen(50, max, 999, moving, true, dt)).toEqual({ health: 50, secondsSinceDamage: 0 });
  });

  it('never revives a wrecked vehicle', () => {
    expect(applyHealthRegen(0, max, 999, moving, false, dt).health).toBe(0);
  });
});
