import type { Input, PlayerVehicleState, VehicleConfig } from './types';
import { HEALTH_REGEN, MOVEMENT, STEERING, VEHICLE_COLLISION } from './config';

const DEG_TO_RAD = Math.PI / 180;

/**
 * §8: below 50% health, top speed drops by 20%. `config.health` is the
 * vehicle's starting (max) health, so `health / config.health` is the
 * current fraction.
 */
export function applyHealthPenalty(config: VehicleConfig, health: number): VehicleConfig {
  const fraction = health / config.health;
  if (fraction >= VEHICLE_COLLISION.lowHealthThreshold) return config;
  return { ...config, maxSpeed: config.maxSpeed * VEHICLE_COLLISION.lowHealthSpeedMultiplier };
}

/**
 * §4.3 Movement: steering weakens as speed rises, and a vehicle cannot turn
 * while stationary. The spec gives no falloff curve, so this is a linear
 * ramp from 0 at a standstill to `STEERING.minTurnFactor` at maxSpeed
 * (config TODO(tune)).
 */
export function turnFactor(speed: number, maxSpeed: number): number {
  const speedAbs = Math.abs(speed);
  if (speedAbs === 0) return 0;
  const t = Math.min(speedAbs / maxSpeed, 1);
  return 1 - t * (1 - STEERING.minTurnFactor);
}

/**
 * §4.3 Movement: integrates one fixed step of arcade-style movement.
 * `speed = clamp(speed + accel·dt, -reverseMax, maxSpeed)`
 * `heading = heading + steerRate·steerInput·turnFactor(speed)·dt`
 * `x = x + sin(heading)·speed·dt`
 * `y = y − cos(heading)·speed·dt`
 *
 * Pure function: no side effects, no Phaser, no Date.now — the same
 * (state, input, config, dt) always produces the same result.
 */
export function stepVehicle(
  state: PlayerVehicleState,
  input: Input,
  config: VehicleConfig,
  dt: number,
): PlayerVehicleState {
  let speed = state.speed;
  let reverseHold = 0;

  if (input.brake) {
    if (speed > 0) {
      // Braking while rolling forward stops at exactly 0; it never flips the
      // car into reverse by itself.
      speed = Math.max(0, speed - config.braking * dt);
    } else {
      // At rest (or already reversing): reverse only after the brake has been
      // held for MOVEMENT.reverseHoldSeconds (§3.2 "hold when stopped").
      reverseHold = state.reverseHold + dt;
      if (reverseHold >= MOVEMENT.reverseHoldSeconds || speed < 0) {
        speed = Math.max(-config.reverseMax, speed - config.acceleration * dt);
      } else {
        speed = 0;
      }
    }
  } else if (input.throttle) {
    speed = Math.min(config.maxSpeed, speed + config.acceleration * dt);
  } else if (speed !== 0) {
    // Coasting: rolling friction slows the car to a true standstill.
    const drag = MOVEMENT.coastDrag * dt;
    speed = Math.abs(speed) <= drag || Math.abs(speed) < MOVEMENT.restSpeedEpsilon ? 0 : speed - Math.sign(speed) * drag;
  }

  // Also covers the speed cap dropping (low-health penalty) below current speed.
  speed = clamp(speed, -config.reverseMax, config.maxSpeed);

  const steerRateRad = config.steerRate * DEG_TO_RAD;
  const heading = state.heading + steerRateRad * input.steer * turnFactor(speed, config.maxSpeed) * dt;

  const x = state.x + Math.sin(heading) * speed * dt;
  const y = state.y - Math.cos(heading) * speed * dt;

  return { ...state, x, y, heading, speed, reverseHold };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Feedback: health slowly regenerates after HEALTH_REGEN.crashFreeSeconds
 * without taking damage, while moving, up to `maxHealth`. Returns the new
 * health and the updated seconds-since-damage counter.
 */
export function applyHealthRegen(
  health: number,
  maxHealth: number,
  secondsSinceDamage: number,
  speed: number,
  tookDamage: boolean,
  dt: number,
): { health: number; secondsSinceDamage: number } {
  if (tookDamage) return { health, secondsSinceDamage: 0 };

  const seconds = secondsSinceDamage + dt;
  if (health <= 0 || health >= maxHealth) return { health, secondsSinceDamage: seconds };
  if (seconds < HEALTH_REGEN.crashFreeSeconds || Math.abs(speed) < HEALTH_REGEN.minSpeed) {
    return { health, secondsSinceDamage: seconds };
  }

  return {
    health: Math.min(maxHealth, health + maxHealth * HEALTH_REGEN.fractionPerSecond * dt),
    secondsSinceDamage: seconds,
  };
}
